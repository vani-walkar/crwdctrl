import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { env } from '../config/env'
import { verifyIdentity } from '../middleware/verifyAuth'

export function configureSocket(http: HttpServer) {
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
    socket.emit('server_time', { now: Date.now() })
  })

  return io
}
