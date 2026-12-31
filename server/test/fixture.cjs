const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { mongo: { MongoClient } } = require('mongoose')

async function until(probe, description, timeout = 7_000) {
  const deadline = Date.now() + timeout
  do {
    const value = await probe()
    if (value) return value
    await delay(150)
  } while (Date.now() < deadline)
  throw new Error(`Timed out waiting for ${description}`)
}

function testProcess({ cwd, args, env, url, description }) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, windowsHide: true })
  let output = ''
  let stopped = false
  const done = new Promise((resolve) => {
    child.once('error', (error) => { output += String(error) })
    child.once('close', () => {
      stopped = true
      resolve()
    })
  })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data })
  return {
    async ready() {
      await until(async () => {
        if (stopped) throw new Error(`${description} exited.\n${output}`)
        const response = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => null)
        return response?.ok
      }, description, 20_000)
    },
    async stop() {
      if (!stopped) child.kill()
      await done
    },
    get output() { return output },
  }
}

function fixture({ port = process.env.DUO_TEST_API_PORT ?? '37401', clientOrigin, campusHubs = '' } = {}) {
  const uri = new URL(process.env.DUO_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:37028/?replicaSet=duoWeb')
  assert.equal(uri.protocol, 'mongodb:')
  assert.ok(['127.0.0.1', 'localhost'].includes(uri.hostname), 'Use a dedicated local MongoDB replica set for this test.')
  uri.pathname = `/duo_test_${randomUUID().replaceAll('-', '')}`
  const client = new MongoClient(uri.href, { serverSelectionTimeoutMS: 5000 })
  const db = client.db()
  const url = `http://127.0.0.1:${port}`
  let connected = false
  return {
    url,
    db,
    async connect() {
      await client.connect()
      connected = true
    },
    async close() {
      try { if (connected) await db.dropDatabase() } finally { await client.close() }
    },
    startApi() {
      return testProcess({
        cwd: resolve(__dirname, '..'), args: ['dist/index.js'], description: 'Duo API', url: `${url}/health`,
        env: {
          NODE_ENV: 'test', DEV_BYPASS_AUTH: 'true', DEV_SKIP_QUORUM: 'false', PORT: port,
          CLIENT_ORIGIN: clientOrigin ?? 'http://localhost:5173', MONGODB_URI: uri.href, CAMPUS_HUBS_JSON: campusHubs,
        },
      })
    },
  }
}

module.exports = { fixture, testProcess, until }
