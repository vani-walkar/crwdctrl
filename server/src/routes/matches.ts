import { Router, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { verifyAuth } from '../middleware/verifyAuth'
import { createMatch, joinMatch, loadMatchState, MatchError, viewFor } from '../services/matches'
import { beginSecondHalf, changeGame, live, requireGame, resetCooldowns, startGame, type GameTransaction } from '../services/gameEngine'
import { reopenRepairedHub, resolveTamper } from '../services/tamper'
import { hubIds } from '../config/gameConfig'
import { Match } from '../models/Match'
import { TamperReport } from '../models/TamperReport'

const joinCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/)
const joinSchema = z.strictObject({
  displayName: z.string().trim().min(1).max(40),
  squadName: z.string().trim().normalize().min(1).max(40),
})

const handleError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }
  if (error instanceof MatchError) {
    response.status(error.status).json({ error: error.message })
    return
  }
  next(error)
}

export function matchesRouter(publish: (state: Awaited<ReturnType<typeof loadMatchState>>) => void) {
  const router = Router()
  router.use(verifyAuth)

  router.post('/', async (_request, response) => {
    const state = await createMatch(response.locals.userId)
    response.status(201).json(viewFor(state, response.locals.userId))
  })

  router.post('/:joinCode/join', async (request, response) => {
    const joinCode = joinCodeSchema.safeParse(request.params.joinCode)
    const input = joinSchema.safeParse(request.body)
    if (!joinCode.success || !input.success) {
      throw new MatchError(400, 'Provide a six-character join code, display name, and squad name. Names must be 1–40 characters.')
    }
    const userId = response.locals.userId
    const { displayName, squadName } = input.data
    const { state, added } = await joinMatch(joinCode.data, userId, displayName, squadName)
    if (added) publish(state)
    response.json(viewFor(state, userId))
  })

  router.get('/:matchId/state', async (request, response) => {
    const matchId = z.uuid().safeParse(request.params.matchId)
    if (!matchId.success) throw new MatchError(400, 'Invalid match ID.')
    const state = await loadMatchState(matchId.data)
    response.json(viewFor(state, response.locals.userId))
  })

  function hostAction(path: string, apply: (game: GameTransaction, params: Record<string, string>, body: unknown) => Promise<unknown> | void) {
    router.post(`/:matchId/host/${path}`, async (request, response) => {
      const matchId = z.uuid().safeParse(request.params.matchId)
      if (!matchId.success) throw new MatchError(400, 'Invalid match ID.')
      const userId = response.locals.userId
      const { state } = await changeGame(matchId.data, async (game) => {
        if (game.state.match.createdBy !== userId) throw new MatchError(403, 'Only the host can do that.')
        await apply(game, request.params, request.body)
      })
      publish(state)
      response.json(viewFor(state, userId))
    })
  }

  hostAction('start', ({ state, now }) => startGame(state, now))
  hostAction('halftime', ({ state, now }) => {
    requireGame(state.match.status === 'half1', 'Halftime is only available during the first half.')
    beginSecondHalf(state, now)
  })
  hostAction('reset-cooldowns', ({ state }) => {
    requireGame(live(state), 'The match is not in play.')
    resetCooldowns(state)
  })
  hostAction('hubs/:hubId/reopen', (game, { hubId }) => {
    const hub = z.enum(hubIds).safeParse(hubId)
    if (!hub.success) throw new MatchError(400, 'Invalid hub.')
    return reopenRepairedHub(game, hub.data)
  })
  hostAction('squads/:squadId/solo-override', ({ state }, { squadId }, body) => {
    const input = z.strictObject({ enabled: z.boolean() }).safeParse(body)
    if (!input.success) throw new MatchError(400, 'Provide an enabled boolean.')
    requireGame(state.match.status !== 'ended', 'The match has ended.')
    const squad = state.squads.find((entry) => entry.squadId === squadId)
    if (!squad) throw new MatchError(404, 'Squad not found.')
    squad.soloOverride = input.data.enabled
  })
  hostAction('reports/:reportId/resolve', (game, { reportId }, body) => {
    const input = z.strictObject({ status: z.enum(['approved', 'rejected']) }).safeParse(body)
    if (!input.success) throw new MatchError(400, 'Choose approved or rejected.')
    return resolveTamper(game, reportId, input.data.status)
  })

  router.get('/:matchId/host/reports/:reportId/photo', async (request, response) => {
    const { matchId, reportId } = request.params
    if (!z.uuid().safeParse(matchId).success || !/^[a-f0-9]{24}$/i.test(reportId)) throw new MatchError(400, 'Invalid photo reference.')
    if (!(await Match.exists({ matchId, createdBy: response.locals.userId }))) throw new MatchError(403, 'Only the host can view this photo.')
    const report = await TamperReport.findOne({ matchId, _id: reportId }).select('+photo +photoType')
    if (!report?.photo || !report.photoType) throw new MatchError(404, 'Photo not found.')
    response.set({ 'Content-Type': report.photoType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).send(report.photo)
  })

  router.use(handleError)
  return router
}
