import type { Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import { z } from 'zod'
import { env } from '../config/env'
import { verifyIdentity } from '../middleware/verifyAuth'
import { loadMatchState, MatchError, viewFor, type MatchState } from '../services/matches'
import { hubIds } from '../config/gameConfig'
import { changeGame, scanHub, solveDepositRiddle, type GameTransaction, type GameUpdate } from '../services/gameEngine'
import { reportTamper } from '../services/tamper'

const joinPayload = z.strictObject({ matchId: z.uuid() })
const matchRoom = (matchId: string) => `match:${matchId}`
const squadRoom = (matchId: string, squadId: string) => `${matchRoom(matchId)}:squad:${squadId}`
const scanPayload = z.strictObject({ hubId: z.enum(hubIds) })
const solvePayload = z.strictObject({ clueId: z.uuid(), answer: z.string().regex(/^\d{1,16}$/) })
const photoPayload = z.strictObject({ hubId: z.enum(hubIds), photo: z.strictObject({ type: z.string(), data: z.string().max(349528) }) })

export function configureSocket(http: HttpServer) {
  const sessions = new Map<string, Map<string, { socketId: string; order: number }>>()
  let connectionOrder = 0
  const io = new Server(http, {
    maxHttpBufferSize: 400_000,
    cors: { origin: env.CLIENT_ORIGIN },
    allowRequest: (request, done) => {
      const { origin } = request.headers
      done(null, origin === undefined || origin === env.CLIENT_ORIGIN)
    },
  })

  io.use(async (socket, next) => {
    const { token, devUserId } = socket.handshake.auth
    try {
      socket.data.userId = await verifyIdentity(token, devUserId)
    } catch {
      next(new Error('Sign in to continue.'))
      return
    }
    next()
  })

  io.on('connection', (socket) => {
    const userId: string = socket.data.userId
    const order = connectionOrder++
    let matchId: string | undefined
    let joining = false
    socket.emit('server_time', { now: Date.now() })

    socket.on('join_match', async (input: unknown, reply: unknown) => {
      if (typeof reply !== 'function') return
      const payload = joinPayload.safeParse(input)
      if (!payload.success) return reply({ ok: false, error: 'Invalid match ID.' })
      const requestedId = payload.data.matchId
      if (joining) return reply({ ok: false, error: 'A match join is already in progress.' })
      if (matchId && matchId !== requestedId) return reply({ ok: false, error: 'Reconnect to join another match.' })

      joining = true
      try {
        const state = viewFor(await loadMatchState(requestedId), userId)
        if (!socket.connected) return

        await socket.join(matchRoom(requestedId))
        if (state.squad) await socket.join(squadRoom(requestedId, state.squad.squadId))
        if (!socket.connected) return

        const members = sessions.get(requestedId) ?? new Map()
        const previous = members.get(userId)
        if (previous && previous.order > order) {
          reply({ ok: false, error: 'A newer connection is already active for this match.' })
          socket.disconnect(true)
          return
        }
        sessions.set(requestedId, members)
        members.set(userId, { socketId: socket.id, order })
        matchId = requestedId
        if (previous && previous.socketId !== socket.id) {
          const oldSocket = io.sockets.sockets.get(previous.socketId)
          oldSocket?.emit('notification', { message: 'This match was opened on another connection.' })
          oldSocket?.disconnect(true)
        }
        sendState(socket, state)
        reply({ ok: true, state })
        // Catch any roster change committed before this socket was registered for broadcasts.
        void loadMatchState(requestedId).then((latest) => {
          if (socket.connected && (latest.match.lobbyVersion ?? 0) > socket.data.lobbyVersion) {
            sendState(socket, viewFor(latest, userId))
          }
        }).catch((error: unknown) => {
          console.error('Could not refresh the match socket.', error instanceof Error ? error.name : 'Unknown error')
        })
      } catch (error) {
        if (!(error instanceof MatchError)) console.error('Could not join the match socket.', error instanceof Error ? error.name : 'Unknown error')
        reply({ ok: false, error: error instanceof MatchError ? error.message : 'Could not join the match.' })
      } finally {
        joining = false
      }
    })

    type ActionResult = Omit<GameUpdate, 'state'>
    function action<T>(event: string, schema: z.ZodType<T>, apply: (game: GameTransaction, payload: T) => ActionResult | Promise<ActionResult>) {
      socket.on(event, async (input: unknown, reply: unknown) => {
        if (typeof reply !== 'function') return
        const payload = schema.safeParse(input)
        if (!payload.success) return reply({ ok: false, error: 'Invalid hub, riddle answer, or photo.' })
        if (!matchId || sessions.get(matchId)?.get(userId)?.socketId !== socket.id) {
          return reply({ ok: false, error: 'Join the match on this connection first.' })
        }
        try {
          const { state, ...result } = await changeGame(matchId, (game) => apply(game, payload.data))
          publish(state)
          reply({ ok: true, ...result })
        } catch (error) {
          if (!(error instanceof MatchError)) console.error('Game action failed.', error instanceof Error ? error.name : 'Unknown error')
          reply({ ok: false, error: error instanceof MatchError ? error.message : 'Could not complete the game action.' })
        }
      })
    }

    action('scan_hub', scanPayload, (game, { hubId }) => scanHub(game, userId, hubId))
    action('solve_clue', solvePayload, (game, { clueId, answer }) => solveDepositRiddle(game, userId, clueId, answer))
    action('report_issue', photoPayload, (game, { hubId, photo }) => reportTamper(game, userId, hubId, photo))

    socket.on('disconnect', () => {
      if (!matchId) return
      const members = sessions.get(matchId)
      if (members?.get(userId)?.socketId !== socket.id) return
      members.delete(userId)
      if (members.size === 0) sessions.delete(matchId)
    })
  })

  function sendState(socket: Socket, state: ReturnType<typeof viewFor>, clueRooms?: Set<string>) {
    if (state.lobbyVersion < (socket.data.lobbyVersion ?? 0)) return
    const previous = socket.data.gameState as ReturnType<typeof viewFor> | undefined
    socket.data.lobbyVersion = state.lobbyVersion
    socket.data.gameState = state
    socket.emit('match_state', state)
    if (!previous) return
    const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
    for (const [index, hub] of state.hubs.entries()) {
      if (changed(hub, previous.hubs[index])) socket.emit('hub_updated', hub)
    }
    if (state.squad && changed(state.squad, previous.squad)) socket.emit('squad_updated', state.squad)
    const clue = state.squad?.activeClue
    if (clue?.riddle && state.squad && changed(clue, previous.squad?.activeClue)) {
      const room = squadRoom(state.matchId, state.squad.squadId)
      if (clueRooms && !clueRooms.has(room)) {
        clueRooms.add(room)
        io.to(room).emit('private_clue', clue)
      }
    }
    if (changed(state.squads, previous.squads) || state.status !== previous.status) {
      const standings = state.squads.map(({ squadId, name, totalCash, stats }) => ({ squadId, name, totalCash, stats })).sort((a, b) => b.totalCash - a.totalCash)
      socket.emit('leaderboard_updated', { squads: standings, final: state.status === 'ended' })
    }
    if (state.status !== previous.status) {
      const message = { lobby: 'Lobby open.', half1: 'Match started.', halftime: 'Halftime.', half2: 'Second half started. Roles swapped.', ended: 'Match complete.' }[state.status]
      socket.emit('notification', { message })
    }
  }

  function publish(state: MatchState) {
    const members = sessions.get(state.match.matchId)
    const clueRooms = new Set<string>()
    for (const [userId, { socketId }] of members ?? []) {
      const socket = io.sockets.sockets.get(socketId)
      if (socket && (state.match.lobbyVersion ?? 0) >= socket.data.lobbyVersion) {
        sendState(socket, viewFor(state, userId), clueRooms)
      }
    }
  }
  return { publish }
}
