const { spawn } = require('node:child_process')
const { resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const server = resolve(__dirname, '../server')
const web = resolve(__dirname, '../chor-police-web')
const children = new Set()
let stopping = false

function stop() {
  stopping = true
  for (const child of children) child.kill()
}

function run(label, cwd, args, env = process.env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true })
  children.add(child)
  return new Promise((resolve) => {
    child.once('error', (error) => resolve(`${label} could not start (${error.code ?? error.name}).`))
    child.once('exit', (code, signal) => resolve(code === 0 ? null : `${label} exited (${code ?? signal}).`))
    child.once('close', () => children.delete(child))
  })
}

async function main() {
  const webEnv = { ...process.env }
  require('../server/node_modules/dotenv').config({ path: resolve(server, '.env'), quiet: true })
  if (!process.env.MONGODB_URI?.trim()) {
    throw new Error('Set MONGODB_URI in server/.env to an Atlas database or a running local replica set.')
  }
  const port = readPort('PORT', 4000)
  const webPort = readPort('DEV_WEB_PORT', 5173)
  const origin = `http://localhost:${webPort}`
  const api = `http://127.0.0.1:${port}`
  const buildError = await run('API build', server, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'])
  if (stopping) return
  if (buildError) throw new Error(buildError)

  const apiExit = run('Duo API', server, ['dist/index.js'], {
    ...process.env, NODE_ENV: 'development', PORT: String(port), CLIENT_ORIGIN: origin,
  })
  const health = await Promise.race([apiExit, waitForApi(api)])
  if (stopping) return
  if (health !== true) {
    throw new Error(`${health ?? 'The Duo API exited during startup.'} Check the port and MongoDB settings in server/.env.`)
  }

  const webExit = run('Web app', web, ['node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', String(webPort), '--strictPort'], {
    ...webEnv, NODE_ENV: 'development', VITE_SOCKET_URL: api,
  })
  console.log(`Host page: ${origin}/host`)
  const failure = await Promise.race([apiExit, webExit])
  if (!stopping) throw new Error(failure ?? 'A local app process stopped.')
}

function readPort(name, fallback) {
  const port = Number(process.env[name] ?? fallback)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name} must be between 1 and 65535.`)
  return port
}

async function waitForApi(api) {
  const deadline = Date.now() + 20_000
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(`${api}/health`, { signal: AbortSignal.timeout(750) })
      if (response.ok && (await response.json()).ok) return true
    } catch {
      // The API may still be connecting to MongoDB.
    }
    await delay(250)
  }
  return 'API health check timed out.'
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
}).finally(stop)
