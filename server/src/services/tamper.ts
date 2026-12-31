import { Types } from 'mongoose'
import { gameConfig as rules, type HubId } from '../config/gameConfig'
import { ScanLog } from '../models/ScanLog'
import { TamperReport } from '../models/TamperReport'
import { clearHubQuorum, hubFor, live, reactivateHub, requireGame, routeClue, squadFor, type GameTransaction } from './gameEngine'
import { MatchError } from './matches'

const maxPhotoBytes = 256 * 1024
const validTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

function readPhoto(photo: { type: string; data: string }) {
  const bytes = Buffer.from(photo.data, 'base64')
  if (!validTypes.has(photo.type) || !bytes.length || bytes.length > maxPhotoBytes || bytes.toString('base64') !== photo.data) {
    throw new MatchError(400, 'Provide a JPEG, PNG, or WebP photo up to 256 KiB.')
  }
  const matchesType = photo.type === 'image/jpeg' ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    : photo.type === 'image/png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (!matchesType) throw new MatchError(400, 'The uploaded photo does not match its file type.')
  return bytes
}

export async function reportTamper(game: GameTransaction, userId: string, hubId: HubId, photo: { type: string; data: string }) {
  const { state, session, now } = game
  requireGame(live(state), 'The match is not in play.')
  const squad = squadFor(state, userId)
  const hub = hubFor(state, hubId)
  requireGame(hub.status === 'active', `${hubId} is already offline.`)
  requireGame(state.reports.length < 24, 'This match has reached its photo report limit.')
  const bytes = readPhoto(photo)
  const excluded = [squad.squadId, ...hub.activeTimers.map(({ squadId }) => squadId)]
  const suspect = await ScanLog.findOne({ matchId: state.match.matchId, hubId, createdAt: { $gte: new Date(now - rules.tamperLookbackMs) },
    squadId: { $nin: excluded } }).sort({ createdAt: -1, _id: -1 }).session(session).lean()
  const _id = new Types.ObjectId()
  const report = await new TamperReport({ _id, matchId: state.match.matchId, hubId, reportedBySquadId: squad.squadId,
    suspectSquadId: suspect?.squadId, status: 'pending', createdAt: new Date(now), photo: bytes, photoType: photo.type,
    photoUrl: `/api/matches/${state.match.matchId}/host/reports/${_id}/photo`,
  }).save({ session })
  const { photo: _photo, photoType: _photoType, ...metadata } = report.toObject()
  state.reports.unshift(metadata)
  hub.status = 'offline'
  hub.isGolden = false
  hub.activeTimers = []
  await clearHubQuorum(game, hubId)
  for (const entry of state.squads) {
    if (entry.activeClue?.targetHubId === hubId) await routeClue(state, entry, session)
  }
  return { status: 'pending', message: `Report submitted. ${hubId} is offline pending review.` }
}

export async function resolveTamper(game: GameTransaction, reportId: string, status: 'approved' | 'rejected' | 'false_report') {
  const { state, session } = game
  requireGame(live(state), 'Report review closes at full time.')
  const report = state.reports.find(({ _id }) => _id.toString() === reportId)
  if (!report) throw new MatchError(404, 'Report not found.')
  requireGame(report.status === 'pending', 'This report has already been resolved.')
  const approved = status === 'approved'
  const penalized = state.squads.find(({ squadId }) => squadId === (approved ? report.suspectSquadId : report.reportedBySquadId))
  if (penalized) {
    const ratio = approved ? rules.approvedTamperPenaltyRatio : rules.falseReportPenaltyRatio
    penalized.totalCash -= Math.floor(penalized.totalCash * ratio)
  }
  report.status = status
  await TamperReport.updateOne({ _id: report._id }, { $set: { status } }, { session })
  if (approved) await clearHubQuorum(game, report.hubId)
  else await reactivateHub(game, hubFor(state, report.hubId))
  return { status, message: `Report ${approved ? 'approved' : 'dismissed'}.` }
}

export async function reopenRepairedHub(game: GameTransaction, hubId: HubId) {
  const { state } = game
  requireGame(state.match.status === 'lobby' || live(state), 'Hubs can only be reopened before full time.')
  const hub = hubFor(state, hubId)
  requireGame(hub.status === 'offline', `${hubId} is already active.`)
  requireGame(!state.reports.some((report) => report.hubId === hubId && report.status === 'pending'), 'Review the pending report before reopening this hub.')
  await reactivateHub(game, hub)
}
