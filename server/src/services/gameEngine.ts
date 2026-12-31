import { randomInt, randomUUID } from 'node:crypto'
import mongoose, { type ClientSession } from 'mongoose'
import { env } from '../config/env'
import { depositHubs, gameConfig as rules, hasPlayableHubPair, type HubId } from '../config/gameConfig'
import { Hub } from '../models/Hub'
import { Match } from '../models/Match'
import { ScanLog } from '../models/ScanLog'
import { Squad } from '../models/Squad'
import { createClue, verifyClueAnswer } from './clues'
import { MatchError, readMatchState, requireDatabase, type MatchState } from './matches'

export type GameUpdate = { state: MatchState; message?: string; status?: string; expiresInMs?: number }
export type GameHub = MatchState['hubs'][number]
export type GameSquad = MatchState['squads'][number]
export type GameTransaction = { state: MatchState; session: ClientSession; now: number }

export function requireGame(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MatchError(409, message)
}

export function live(state: MatchState) {
  return state.match.status === 'half1' || state.match.status === 'half2'
}

export function squadFor(state: MatchState, userId: string) {
  const squad = state.squads.find(({ members }) => members.some((member) => member.userId === userId))
  if (!squad) throw new MatchError(403, 'Join a squad before playing.')
  return squad
}

export function hubFor(state: MatchState, hubId: HubId) {
  const hub = state.hubs.find((entry) => entry.hubId === hubId)
  if (!hub) throw new MatchError(404, 'Hub not found.')
  return hub
}

// The match write is the contention point for every scan, tick and host action. MongoDB retries write conflicts.
export async function changeGame(matchId: string, apply: (game: GameTransaction) => Promise<Omit<GameUpdate, 'state'> | void> | Omit<GameUpdate, 'state'> | void): Promise<GameUpdate> {
  requireDatabase()
  return mongoose.connection.transaction(async (session) => {
    const locked = await Match.findOneAndUpdate({ matchId }, { $inc: { lobbyVersion: 1 } }, { session, returnDocument: 'after' })
    if (!locked) throw new MatchError(404, 'Match not found.')
    const state = await readMatchState(matchId, session)
    const previousHubs = state.hubs.map((hub) => JSON.stringify(hub))
    const previousSquads = state.squads.map((squad) => JSON.stringify(squad))
    const now = Date.now()
    const oldPhase = state.match.status
    await advanceGame(state, now, session)
    const phaseBeforeAction = state.match.status
    if (oldPhase !== phaseBeforeAction) await clearQuorumPings(matchId, session)
    const result = await apply({ state, session, now })
    if (phaseBeforeAction !== state.match.status) await clearQuorumPings(matchId, session)
    scheduleTick(state, now)
    await Match.replaceOne({ _id: state.match._id }, state.match, { session })
    for (const [index, hub] of state.hubs.entries()) {
      if (JSON.stringify(hub) !== previousHubs[index]) await Hub.replaceOne({ _id: hub._id }, hub, { session })
    }
    for (const [index, squad] of state.squads.entries()) {
      if (JSON.stringify(squad) !== previousSquads[index]) await Squad.replaceOne({ _id: squad._id }, squad, { session })
    }
    return { state, ...result }
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })
}

async function clearQuorumPings(matchId: string, session: ClientSession, hubId?: HubId) {
  await ScanLog.updateMany({ matchId, ...(hubId ? { hubId } : {}), action: 'quorum_ping', 'meta.consumed': { $ne: true } },
    { $set: { 'meta.consumed': true } }, { session })
}

export async function clearHubQuorum({ state, session }: GameTransaction, hubId: HubId) {
  await clearQuorumPings(state.match.matchId, session, hubId)
  for (const squad of state.squads) if (squad.pendingScans) delete squad.pendingScans[hubId]
}

function clearRound(squad: GameSquad) {
  squad.unbankedCash = 0
  squad.activeClue = null
  squad.getawayUntil = undefined
  squad.getawayHubId = undefined
  squad.freezeUntil = undefined
  squad.hubCooldowns = {}
  squad.pendingScans = {}
  squad.recentBusts = {}
}

export function beginSecondHalf(state: MatchState, time: number) {
  state.match.status = 'half2'
  state.match.phaseEndsAt = new Date(time + state.match.halfDurationSec * 1000)
  for (const squad of state.squads) {
    clearRound(squad)
    squad.role = squad.role === 'chor' ? 'police' : 'chor'
  }
  for (const hub of state.hubs) {
    hub.activeTimers = []
    hub.raidCooldownUntil = undefined
    hub.isGolden = false
  }
}

function phaseEnd(state: MatchState) {
  if (state.match.phaseEndsAt) return +state.match.phaseEndsAt
  return +(state.match.startedAt ?? new Date()) + state.match.halfDurationSec * 1000 * (state.match.status === 'half2' ? 2 : 1)
}

function goldenAt(state: MatchState, hub: GameHub, when: number) {
  return state.match.goldenHubIds.includes(hub.hubId) && when >= phaseEnd(state) - rules.goldenSurgeDurationMs
}

function payout(state: MatchState, hub: GameHub, when: number) {
  return rules.stealBaseCash * (goldenAt(state, hub, when) ? rules.goldenMultiplier : hub.isReserve ? rules.reserveMultiplier : 1)
}

export async function routeClue(state: MatchState, squad: GameSquad, session: ClientSession) {
  // While carrying cash, the getaway hub remains the source of the steal even after the getaway window ends.
  const source = squad.getawayHubId
  const eligible = source ? depositHubs(state.hubs, source) : []
  squad.activeClue = null
  if (source && eligible.length) {
    const target = eligible[randomInt(eligible.length)]
    squad.activeClue = await createClue(source, target.hubId, target.name, new Date(phaseEnd(state)), session)
  }
}

export async function restoreUnroutedClues(state: MatchState, session: ClientSession) {
  for (const squad of state.squads) {
    if (squad.unbankedCash > 0 && !squad.activeClue) await routeClue(state, squad, session)
  }
}

export async function reactivateHub(game: GameTransaction, hub: GameHub) {
  const { state, session, now } = game
  await clearHubQuorum(game, hub.hubId)
  hub.status = 'active'
  hub.activeTimers = []
  hub.isGolden = live(state) && goldenAt(state, hub, now)
  if (live(state)) await restoreUnroutedClues(state, session)
}

export async function upgradeLegacyClues() {
  const matchIds = await Squad.distinct('matchId', { 'activeClue.targetHubId': { $exists: true }, 'activeClue.clueId': { $exists: false } })
  const liveMatches = await Match.distinct('matchId', { matchId: { $in: matchIds }, status: { $in: ['half1', 'halftime', 'half2'] } })
  for (const matchId of liveMatches) {
    await changeGame(matchId, async ({ state, session }) => {
      if (!live(state)) return
      for (const squad of state.squads) {
        const clue = squad.activeClue
        if (!clue || clue.clueId) continue
        if (!squad.getawayHubId) {
          const steal = await ScanLog.findOne({ matchId, squadId: squad.squadId, action: 'steal_start' })
            .sort({ createdAt: -1 }).session(session).lean()
          squad.getawayHubId = steal?.hubId
        }
        await routeClue(state, squad, session)
      }
    })
  }
}

async function finishTimers(state: MatchState, until: number, session: ClientSession) {
  for (const hub of state.hubs) {
    if (hub.status === 'offline') {
      hub.activeTimers = []
      continue
    }
    const completed = hub.activeTimers.filter(({ endsAt }) => +endsAt <= until)
    if (!completed.length) continue
    hub.activeTimers = hub.activeTimers.filter(({ endsAt }) => +endsAt > until)
    for (const timer of completed) {
      const squad = state.squads.find(({ squadId }) => squadId === timer.squadId)
      if (!squad || squad.role !== 'chor') continue
      const end = +timer.endsAt
      squad.getawayUntil = new Date(end + rules.getawayWindowMs)
      squad.getawayHubId = hub.hubId
      squad.hubCooldowns = { ...squad.hubCooldowns, [hub.hubId]: end + rules.hubCooldownMs }
      if (timer.kind === 'steal') {
        squad.unbankedCash += payout(state, hub, end)
        await routeClue(state, squad, session)
      } else {
        hub.vaultPool += squad.unbankedCash
        squad.totalCash += squad.unbankedCash
        squad.unbankedCash = 0
        squad.activeClue = null
        squad.stats.steals = (squad.stats.steals ?? 0) + 1
      }
    }
  }
}

async function advanceGame(state: MatchState, now: number, session: ClientSession) {
  if (state.match.status === 'halftime') beginSecondHalf(state, +(state.match.phaseEndsAt ?? new Date(now)))
  while (live(state)) {
    const end = phaseEnd(state)
    await finishTimers(state, Math.min(now, end), session)
    if (now < end) {
      for (const hub of state.hubs) hub.isGolden = hub.status === 'active' && goldenAt(state, hub, now)
      return
    }
    if (state.match.status === 'half1') beginSecondHalf(state, end)
    else {
      state.match.status = 'ended'
      for (const hub of state.hubs) { hub.activeTimers = []; hub.isGolden = false }
      for (const squad of state.squads) clearRound(squad)
    }
  }
}

function scheduleTick(state: MatchState, now: number) {
  if (!live(state)) { state.match.nextTickAt = undefined; return }
  const end = phaseEnd(state)
  const surge = end - rules.goldenSurgeDurationMs
  state.match.nextTickAt = new Date(Math.min(end, surge > now ? surge : end,
    ...state.hubs.flatMap((hub) => hub.activeTimers.map(({ endsAt }) => +endsAt))))
}

export function startGame(state: MatchState, now: number) {
  requireGame(state.match.status === 'lobby', 'This match has already started.')
  requireGame(state.squads.length >= 2, 'At least two squads are required.')
  requireGame(state.squads.every((squad) => squad.soloOverride || squad.members.length === rules.playersPerSquad), 'Every squad needs two players or a solo override.')
  requireGame(hasPlayableHubPair(state.hubs), 'At least two active hubs with numbers two or more apart are required.')
  const unassigned = [...state.squads]
  const chorCount = Math.min(unassigned.length - 1, Math.round(unassigned.length * rules.chorRatio))
  for (let i = 0; i < chorCount; i += 1) unassigned.splice(randomInt(unassigned.length), 1)[0].role = 'chor'
  for (const squad of unassigned) squad.role = 'police'
  state.match.status = 'half1'
  state.match.startedAt = new Date(now)
  state.match.phaseEndsAt = new Date(now + state.match.halfDurationSec * 1000)
  for (const hub of state.hubs) hub.isGolden = hub.status === 'active' && goldenAt(state, hub, now)
}

export function resetCooldowns(state: MatchState) {
  for (const squad of state.squads) {
    squad.hubCooldowns = {}
    squad.recentBusts = {}
    squad.freezeUntil = undefined
  }
  for (const hub of state.hubs) hub.raidCooldownUntil = undefined
}

export async function logScan(game: GameTransaction, hub: GameHub, squad: GameSquad, userId: string, action: 'quorum_ping' | 'steal_start' | 'deposit_start' | 'bust' | 'raid' | 'freeze', meta?: object) {
  await new ScanLog({ matchId: game.state.match.matchId, hubId: hub.hubId, squadId: squad.squadId,
    userId, role: squad.role, createdAt: new Date(game.now), action, meta }).save({ session: game.session })
}

export async function checkDuoQuorum(game: GameTransaction, hub: GameHub, squad: GameSquad, userId: string, reportId?: string) {
  const pending = { matchId: game.state.match.matchId, squadId: squad.squadId, action: 'quorum_ping' as const, 'meta.consumed': { $ne: true } }
  if (!squad.soloOverride && !env.DEV_SKIP_QUORUM) {
    await logScan(game, hub, squad, userId, 'quorum_ping', reportId ? { reportId } : undefined)
    const distinct = await ScanLog.distinct('userId', {
      ...pending, hubId: hub.hubId, createdAt: { $gt: new Date(game.now - rules.quorumWindowMs) },
      'meta.reportId': reportId ?? { $exists: false },
      userId: { $in: squad.members.map((member) => member.userId) },
    }).session(game.session)
    if (distinct.length < rules.minQuorumScans) {
      const pendingScans = Object.fromEntries(Object.entries(squad.pendingScans ?? {}).filter(([, expiry]) => expiry > game.now))
      squad.pendingScans = { ...pendingScans, [hub.hubId]: game.now + rules.quorumWindowMs }
      return false
    }
  }
  await ScanLog.updateMany(pending, { $set: { 'meta.consumed': true } }, { session: game.session })
  squad.pendingScans = {}
  return true
}

export const waitingForTeammate = { status: 'waiting_for_teammate', expiresInMs: rules.quorumWindowMs, message: 'Waiting for your teammate to scan this hub.' }

export function solveDepositRiddle(game: GameTransaction, userId: string, clueId: string, answer: string) {
  requireGame(live(game.state), 'The match is not in play.')
  const squad = squadFor(game.state, userId)
  const clue = squad.activeClue
  requireGame(squad.role === 'chor' && squad.unbankedCash > 0 && clue?.clueId === clueId, 'This deposit riddle is no longer active.')
  requireGame(game.now < +clue.pinExpiresAt, 'This deposit riddle has expired.')
  requireGame(verifyClueAnswer(clue, answer), 'That answer is incorrect. Try again.')
  clue.solvedAt ??= new Date(game.now)
  return { status: 'riddle_solved', message: 'Correct. Your deposit hub is revealed.' }
}

function checkChorAction(game: GameTransaction, hub: GameHub, squad: GameSquad) {
  requireGame(!game.state.hubs.some((entry) => entry.activeTimers.some((timer) => timer.squadId === squad.squadId)), 'Your squad already has an active timer.')
  if (squad.unbankedCash === 0) {
    requireGame(game.now >= (squad.hubCooldowns?.[hub.hubId] ?? 0), 'Your squad is on cooldown at this hub.')
    requireGame(depositHubs(game.state.hubs, hub.hubId).length, 'No active deposit hub is at least two hub numbers away.')
  } else {
    const clue = squad.activeClue
    requireGame(clue, 'No eligible deposit hub is available yet.')
    requireGame(clue.solvedAt && game.now < +clue.pinExpiresAt, 'Solve the riddle to reveal the deposit hub first.')
    requireGame(clue.targetHubId === hub.hubId, 'Scan the revealed deposit hub.')
  }
}

async function handleChorScan(game: GameTransaction, hub: GameHub, squad: GameSquad, userId: string) {
  checkChorAction(game, hub, squad)
  if (!await checkDuoQuorum(game, hub, squad, userId)) return waitingForTeammate
  const kind = squad.unbankedCash === 0 ? 'steal' : 'deposit'
  const endsAt = new Date(game.now + (kind === 'steal' ? rules.stealDurationMs : rules.depositDurationMs))
  hub.activeTimers.push({ timerId: randomUUID(), squadId: squad.squadId, kind, endsAt,
    payoutPreview: kind === 'steal' ? payout(game.state, hub, +endsAt) : squad.unbankedCash, targetHubId: undefined, pinHash: undefined })
  await logScan(game, hub, squad, userId, kind === 'steal' ? 'steal_start' : 'deposit_start')
  return { status: kind + '_started', message: kind === 'steal' ? 'Steal timer started.' : 'Deposit timer started.' }
}

async function handlePoliceScan(game: GameTransaction, hub: GameHub, police: GameSquad, userId: string) {
  if (!await checkDuoQuorum(game, hub, police, userId)) return waitingForTeammate
  const eligible = game.state.squads.filter((chor) => chor.role === 'chor' && game.now >= (police.recentBusts?.[chor.squadId] ?? 0) && (
    hub.activeTimers.some((timer) => timer.squadId === chor.squadId) ||
    (chor.getawayHubId === hub.hubId && game.now < +(chor.getawayUntil ?? 0))
  ))
  if (eligible.length) {
    let seized = 0
    for (const chor of eligible) {
      seized += chor.unbankedCash
      if (!chor.unbankedCash && hub.activeTimers.some((timer) => timer.squadId === chor.squadId && timer.kind === 'steal')) {
        chor.totalCash = Math.max(0, chor.totalCash - rules.baitBustPenaltyCash)
      }
      chor.unbankedCash = 0
      chor.activeClue = null
      chor.getawayUntil = undefined
      chor.getawayHubId = undefined
      for (const entry of game.state.hubs) entry.activeTimers = entry.activeTimers.filter((timer) => timer.squadId !== chor.squadId)
      police.recentBusts = { ...police.recentBusts, [chor.squadId]: game.now + rules.duplicateBustCooldownMs }
    }
    police.totalCash += seized
    police.stats.busts = (police.stats.busts ?? 0) + 1
    await logScan(game, hub, police, userId, 'bust', { seized, targets: eligible.map(({ squadId }) => squadId) })
    return { status: 'bust', message: `Bust at ${hub.hubId}. ₹${seized} seized.` }
  }
  if (hub.vaultPool > 0 && game.now >= +(hub.raidCooldownUntil ?? 0)) {
    const amount = Math.min(hub.vaultPool, rules.raidMaxCash)
    hub.vaultPool -= amount
    hub.raidCooldownUntil = new Date(game.now + rules.raidCooldownMs)
    police.totalCash += amount
    police.stats.raids = (police.stats.raids ?? 0) + 1
    await logScan(game, hub, police, userId, 'raid', { amount })
    return { status: 'raid', message: `Vault raided. ₹${amount} seized.` }
  }
  police.freezeUntil = new Date(game.now + rules.policeFreezeMs)
  await logScan(game, hub, police, userId, 'freeze')
  return { status: 'freeze', message: 'False scan. Your squad is frozen for 45 seconds.' }
}

export async function scanHub(game: GameTransaction, userId: string, hubId: HubId) {
  const { state, now } = game
  requireGame(live(state), 'The match is not in play.')
  const squad = squadFor(state, userId)
  const hub = hubFor(state, hubId)
  requireGame(squad.role, 'Your squad has no assigned role.')
  requireGame(now >= +(squad.freezeUntil ?? 0), 'Your squad is frozen.')
  if (hub.status === 'offline') return challengeOfflineReport(game, hub, squad, userId)
  const result = squad.role === 'chor' ? await handleChorScan(game, hub, squad, userId) : await handlePoliceScan(game, hub, squad, userId)
  if (result.status !== 'waiting_for_teammate') hub.lastScan = { squadId: squad.squadId, at: new Date(now) }
  return result
}

async function challengeOfflineReport(game: GameTransaction, hub: GameHub, squad: GameSquad, userId: string) {
  const report = game.state.reports.find((entry) => entry.hubId === hub.hubId && entry.status === 'pending' &&
    entry.reportedBySquadId !== squad.squadId && game.now - +entry.createdAt < rules.tamperLookbackMs)
  requireGame(report, `${hub.hubId} is offline.`)
  if (!await checkDuoQuorum(game, hub, squad, userId, report._id.toString())) return waitingForTeammate
  const { resolveTamper } = await import('./tamper.js')
  await resolveTamper(game, report._id.toString(), 'false_report')
  return { status: 'hub_restored', message: `${hub.hubId} was verified and reopened. Scan again to play.` }
}
