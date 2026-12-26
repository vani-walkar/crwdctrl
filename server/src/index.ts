import { createServer } from 'node:http'
import cors from 'cors'
import express from 'express'
import mongoose from 'mongoose'
import { env } from './config/env'
import { Match } from './models/Match'
import { Hub } from './models/Hub'
import { Squad } from './models/Squad'
import { ScanLog } from './models/ScanLog'
import { TamperReport } from './models/TamperReport'
import { configureSocket } from './socket'

async function start() {
  if (env.MONGODB_URI) {
    await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 })
    await Promise.all([Match.init(), Hub.init(), Squad.init(), ScanLog.init(), TamperReport.init()])
  }

  const app = express()
  app.disable('x-powered-by')
  app.use(cors({ origin: env.CLIENT_ORIGIN }))
  app.get('/health', (_request, response) => {
    const ok = !env.MONGODB_URI || mongoose.connection.readyState === 1
    response.status(ok ? 200 : 503).json({ ok })
  })

  const http = createServer(app)
  configureSocket(http)
  const host = env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
  http.listen(env.PORT, host, () => {
    console.log(`Chor-Police Duo API listening on http://${host}:${env.PORT}`)
  })
}

void start().catch(async (error: unknown) => {
  console.error('Unable to start the Duo API.', error instanceof Error ? error.name : 'Unknown error')
  process.exitCode = 1
  await mongoose.disconnect()
})
