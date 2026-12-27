import { Router, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { verifyAuth } from '../middleware/verifyAuth'
import { createMatch, joinMatch, loadMatchState, MatchError, viewFor } from '../services/matches'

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

  router.use(handleError)
  return router
}
