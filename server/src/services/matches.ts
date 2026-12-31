import { randomInt, randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import type { ClientSession } from 'mongoose'
import { campusHubs } from '../config/campus'
import { gameConfig, hasPlayableHubPair } from '../config/gameConfig'
import { Hub } from '../models/Hub'
import { Match } from '../models/Match'
import { Squad } from '../models/Squad'
import { TamperReport } from '../models/TamperReport'

export class MatchError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export function requireDatabase() {
  if (mongoose.connection.readyState !== 1) {
    throw new MatchError(503, 'Match storage is unavailable.')
  }
}

export async function createMatch(userId: string) {
  requireDatabase()
  const matchId = randomUUID()
  const hubDocuments = campusHubs.map(({ golden, ...hub }) => ({ ...hub, matchId }))
  const goldenHubIds = campusHubs.filter(({ golden }) => golden).map(({ hubId }) => hubId)
  if (!goldenHubIds.length) {
    const eligible = hubDocuments.filter((hub) => !('status' in hub) || hub.status === 'active')
    if (eligible.length) goldenHubIds.push(eligible[randomInt(eligible.length)].hubId)
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const joinCode = randomInt(36 ** 6).toString(36).padStart(6, '0').toUpperCase()
    try {
      return await mongoose.connection.transaction(async (session) => {
        await new Match({ matchId, joinCode, createdBy: userId, goldenHubIds }).save({ session })
        await Hub.insertMany(hubDocuments, { session, ordered: true })
        return readMatchState(matchId, session)
      })
    } catch (error) {
      const duplicateCode = error instanceof mongoose.mongo.MongoServerError &&
        error.code === 11000 && error.keyPattern?.joinCode === 1
      if (!duplicateCode) throw error
    }
  }
  throw new MatchError(503, 'Could not allocate a join code. Try again.')
}

export async function joinMatch(joinCode: string, userId: string, displayName: string, squadName: string) {
  requireDatabase()
  return mongoose.connection.transaction(async (session) => {
    const match = await Match.findOne({ joinCode }).session(session)
    if (!match) throw new MatchError(404, 'Match not found.')
    const { matchId } = match
    if (match.createdBy === userId) throw new MatchError(409, 'The host cannot join as a squad member.')

    const existing = await Squad.exists({ matchId, 'members.userId': userId }).session(session)
    if (existing) return { state: await readMatchState(matchId, session), added: false }
    if (match.status !== 'lobby') throw new MatchError(409, 'This lobby is closed.')

    // Write the match first so concurrent roster changes and a phase transition conflict and retry.
    await Match.updateOne({ _id: match._id }, { $inc: { lobbyVersion: 1 } }, { session })
    const nameKey = squadName.toLowerCase()
    const squad = await Squad.findOne({ matchId, nameKey }).session(session)
    if (squad) {
      if (squad.members.length >= gameConfig.playersPerSquad) throw new MatchError(409, 'That duo is full.')
      squad.members.push({ userId, displayName })
      await squad.save({ session })
    } else {
      await new Squad({ matchId, squadId: randomUUID(), name: squadName, nameKey, members: [{ userId, displayName }] }).save({ session })
    }
    return { state: await readMatchState(matchId, session), added: true }
  })
}

export async function loadMatchState(matchId: string) {
  requireDatabase()
  return mongoose.connection.transaction((session) => readMatchState(matchId, session), { readConcern: { level: 'snapshot' } })
}

export async function readMatchState(matchId: string, session: ClientSession) {
  const match = await Match.findOne({ matchId }).session(session).lean()
  if (!match) throw new MatchError(404, 'Match not found.')
  const hubs = (await Hub.find({ matchId }).session(session).sort({ hubId: 1 }).lean()).map(({ activeTimers, ...hub }) => ({ ...hub,
    activeTimers: activeTimers.map(({ timerId, squadId, kind, endsAt, payoutPreview, targetHubId, pinHash }) => ({
      timerId, squadId, kind, endsAt, payoutPreview, targetHubId, pinHash,
    })),
  }))
  const squads = (await Squad.find({ matchId }).session(session).sort({ name: 1 }).lean()).map(({ stats, ...squad }) => ({ ...squad,
    stats: { steals: stats?.steals ?? 0, busts: stats?.busts ?? 0, raids: stats?.raids ?? 0 },
  }))
  const reports = await TamperReport.find({ matchId }).sort({ createdAt: -1 }).lean()
  return { match, hubs, squads, reports }
}

export type MatchState = Awaited<ReturnType<typeof loadMatchState>>

function squadTimers(squad: MatchState['squads'][number]) {
  return {
    freezeUntil: squad.freezeUntil,
    getawayUntil: squad.getawayUntil,
    getawayHubId: squad.getawayHubId,
    pendingScans: squad.soloOverride ? {} : squad.pendingScans ?? {},
    hubCooldowns: squad.hubCooldowns ?? {},
    bustCooldowns: Object.values(squad.recentBusts ?? {}),
  }
}

export function viewFor({ match, hubs, squads, reports }: MatchState, userId: string) {
  const isHost = match.createdBy === userId
  const squad = squads.find(({ members }) => members.some((member) => member.userId === userId))
  if (!isHost && !squad) throw new MatchError(403, 'Join this match first.')

  return {
    matchId: match.matchId,
    joinCode: match.joinCode,
    status: match.status,
    startedAt: match.startedAt,
    phaseEndsAt: match.phaseEndsAt,
    halfDurationSec: match.halfDurationSec,
    hasPlayableHubPair: hasPlayableHubPair(hubs),
    goldenSurgeStartsAt: match.phaseEndsAt && (match.status === 'half1' || match.status === 'half2') &&
      hubs.some((hub) => hub.status === 'active' && match.goldenHubIds.includes(hub.hubId))
      ? +match.phaseEndsAt - gameConfig.goldenSurgeDurationMs : undefined,
    lobbyVersion: match.lobbyVersion ?? 0,
    isHost,
    reports: reports.map((report) => ({
      id: report._id.toString(), hubId: report.hubId, status: report.status, createdAt: report.createdAt,
      verificationEndsAt: report.status === 'pending' && match.status !== 'ended' ? +report.createdAt + gameConfig.tamperLookbackMs : undefined,
      ...(isHost ? {
        photoUrl: report.photoUrl,
        reporter: squads.find((entry) => entry.squadId === report.reportedBySquadId)?.name,
        suspect: squads.find((entry) => entry.squadId === report.suspectSquadId)?.name,
      } : {}),
    })),
    hubs: hubs.map((hub) => ({
      hubId: hub.hubId,
      name: hub.name,
      zone: hub.zone,
      coordinates: hub.coordinates,
      status: hub.status,
      isReserve: hub.isReserve,
      isGolden: hub.isGolden,
      vaultPool: hub.vaultPool,
      raidCooldownUntil: hub.raidCooldownUntil,
      activeTimerCount: hub.activeTimers.length,
      activeTimers: hub.activeTimers.filter((timer) => isHost || timer.squadId === squad?.squadId)
        .map(({ timerId, squadId, kind, endsAt, payoutPreview }) => ({ timerId, squadId, kind, endsAt, payoutPreview })),
    })),
    squads: squads.map((entry) => ({
      squadId: entry.squadId,
      name: entry.name,
      totalCash: entry.totalCash,
      stats: entry.stats,
      memberCount: entry.members.length,
      ...(isHost ? { members: entry.members.map(({ displayName }) => ({ displayName })), role: entry.role, soloOverride: entry.soloOverride,
        ...squadTimers(entry) } : {}),
    })),
    squad: squad && {
      squadId: squad.squadId,
      name: squad.name,
      role: squad.role,
      members: squad.members.map(({ displayName }) => ({ displayName })),
      soloOverride: squad.soloOverride,
      totalCash: squad.totalCash,
      unbankedCash: squad.unbankedCash,
      activeClue: squad.activeClue?.clueId ? {
        clueId: squad.activeClue.clueId,
        riddle: squad.activeClue.riddle,
        pinExpiresAt: squad.activeClue.pinExpiresAt,
        ...(squad.activeClue.solvedAt ? { targetHubId: squad.activeClue.targetHubId, clueText: squad.activeClue.clueText } : {}),
      } : null,
      ...squadTimers(squad),
      stats: squad.stats,
    },
  }
}
