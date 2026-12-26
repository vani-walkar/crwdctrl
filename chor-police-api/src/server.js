import { createServer } from 'node:http'
import express from 'express'
import { cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { MongoClient } from 'mongodb'
import { Server } from 'socket.io'
import { registerLobby } from './lobby.js'

const production = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT_NAME)
const host = process.env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1')
const port = Number(process.env.PORT ?? 3001)
const local = !production && host === '127.0.0.1'
const { FIREBASE_SERVICE_ACCOUNT_JSON, MONGODB_URI, MONGODB_DB } = process.env

if (!local && (!FIREBASE_SERVICE_ACCOUNT_JSON || !MONGODB_URI || !process.env.CLIENT_ORIGINS)) {
  throw new Error('Firebase credentials, MongoDB, and explicit client origins are required outside local development.')
}

const firebase = FIREBASE_SERVICE_ACCOUNT_JSON
  ? getAuth(initializeApp({ credential: cert(JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON)) }))
  : null
const mongo = MONGODB_URI ? await new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 10_000 }).connect() : null
const collection = mongo?.db(MONGODB_DB || 'chor_police').collection('matches')
const store = {
  load: async (code) => code && collection ? collection.findOne({ _id: code }) : null,
  save: async (room) => { await collection?.replaceOne({ _id: room._id }, room, { upsert: true }) },
}

const app = express()
app.disable('x-powered-by')
app.get('/health', (_request, response) => response.json({ status: 'ok' }))

const server = createServer(app)
const origins = new Set(
  (process.env.CLIENT_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean),
)
const io = new Server(server, {
  maxHttpBufferSize: 400_000,
  cors: { origin: [...origins] },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin
    callback(null, origin === undefined || origins.has(origin))
  },
})

io.use(async (socket, next) => {
  const { token, localId } = socket.handshake.auth
  try {
    if (firebase && typeof token === 'string') {
      socket.data.uid = (await firebase.verifyIdToken(token)).uid
    } else if (!firebase && local && typeof localId === 'string' && /^[\da-f-]{36}$/i.test(localId)) {
      socket.data.uid = localId
    } else {
      return next(new Error('Sign in to connect to the Game API.'))
    }
    next()
  } catch {
    next(new Error('Your sign-in expired. Reconnect to try again.'))
  }
})
registerLobby(io, store)

server.listen(port, host, () => {
  console.log('Chor-Police API listening on http://' + host + ':' + server.address().port)
})
