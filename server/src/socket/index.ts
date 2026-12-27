import type { Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import { z } from 'zod'
import { env } from '../config/env'
import { verifyIdentity } from '../middleware/verifyAuth'
import { loadMatchState, MatchError, viewFor } from '../services/matches'

const joinPayload = z.strictObject({ matchId: z.uuid() })
const matchRoom = (matchId: string) => `match:${matchId}`

export function configureSocket(http: HttpServer) {
  const sessions = new Map<string, Map<string, { socketId: string; order: number }>>()
  let connectionOrder = 0
  const io = new Server(http, {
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
        if (state.squad) await socket.join(`${matchRoom(requestedId)}:squad:${state.squad.squadId}`)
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

    socket.on('disconnect', () => {
      if (!matchId) return
      const members = sessions.get(matchId)
      if (members?.get(userId)?.socketId !== socket.id) return
      members.delete(userId)
      if (members.size === 0) sessions.delete(matchId)
    })
  })

  function sendState(socket: Socket, state: ReturnType<typeof viewFor>) {
    if (state.lobbyVersion < (socket.data.lobbyVersion ?? 0)) return
    socket.data.lobbyVersion = state.lobbyVersion
    socket.emit('match_state', state)
  }

  return {
    publish(state: Awaited<ReturnType<typeof loadMatchState>>) {
      const members = sessions.get(state.match.matchId)
      for (const [userId, { socketId }] of members ?? []) {
        const socket = io.sockets.sockets.get(socketId)
        if (socket && (state.match.lobbyVersion ?? 0) >= socket.data.lobbyVersion) {
          sendState(socket, viewFor(state, userId))
        }
      }
    },
  }
}
