const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const { mongo: { MongoClient } } = require('mongoose')
const { io } = require('../../chor-police-web/node_modules/socket.io-client')

const uri = new URL(process.env.DUO_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:37028/?replicaSet=duoWeb')
assert.equal(uri.protocol, 'mongodb:')
assert.ok(['127.0.0.1', 'localhost'].includes(uri.hostname), 'Use a dedicated local MongoDB replica set for this test.')
uri.pathname = `/duo_test_${randomUUID().replaceAll('-', '')}`
const dbClient = new MongoClient(uri.href)
const db = dbClient.db()
const apiPort = process.env.DUO_TEST_API_PORT ?? '37401'
const api = `http://127.0.0.1:${apiPort}`
const json = { 'content-type': 'application/json' }
const clients = []
const photo = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVJkAAAAASUVORK5CYII=' }
let processUnderTest
let processOutput = ''

async function until(probe, description, timeout = 7_000) {
  const expires = Date.now() + timeout
  while (Date.now() < expires) {
    const value = await probe()
    if (value) return value
    await delay(200)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function rest(method, path, userId, body) {
  const response = await fetch(api + path, {
    method, headers: { ...json, 'x-dev-user-id': userId }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5_000),
  })
  return { status: response.status, data: await response.json() }
}

async function stop() {
  const child = processUnderTest
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill()
  await exited
}

async function boot() {
  const hubs = Array.from({ length: 6 }, (_, index) => ({
    hubId: `H${index + 1}`, name: `Fixture ${index + 1}`, zone: 'Test campus', golden: index === 5, isReserve: index === 1,
    coordinates: { latitude: 19 + index / 1000, longitude: 72 + index / 1000 },
  }))
  processUnderTest = spawn(process.execPath, ['dist/index.js'], { cwd: require('node:path').resolve(__dirname, '..'), windowsHide: true, env: {
    ...process.env, NODE_ENV: 'test', DEV_BYPASS_AUTH: 'true', DEV_SKIP_QUORUM: 'false', PORT: apiPort, MONGODB_URI: uri.href,
    CAMPUS_HUBS_JSON: JSON.stringify(hubs),
  } })
  for (const stream of [processUnderTest.stdout, processUnderTest.stderr]) stream.on('data', (data) => { processOutput += data })
  await until(async () => {
    if (processUnderTest.exitCode !== null) throw new Error(processOutput)
    try { const response = await fetch(`${api}/health`); return response.ok && (await response.json()).ok } catch { return false }
  }, 'health endpoint', 20_000)
}

async function player(userId, matchId) {
  const socket = io(api, { auth: { devUserId: userId }, transports: ['polling'], reconnection: false, timeout: 5_000 })
  clients.push(socket)
  await once(socket, 'connect', { signal: AbortSignal.timeout(5_000) })
  assert.equal((await ack(socket, 'join_match', { matchId })).ok, true)
  return socket
}
const ack = (socket, event, payload) => socket.timeout(7_000).emitWithAck(event, payload)
const scan = (socket, hubId, enteredPin) => ack(socket, 'scan_hub', { hubId, enteredPin })

async function test() {
  await dbClient.connect()
  await boot()
  const created = await rest('POST', '/api/matches', 'host')
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const { matchId, joinCode } = created.data
  assert.equal(created.data.hubs.length, 6)
  const base = `/api/matches/${matchId}`
  const state = async (userId = 'host') => {
    const response = await rest('GET', `${base}/state`, userId)
    assert.equal(response.status, 200, JSON.stringify(response.data))
    return response.data
  }
  const host = async (path, body) => {
    const response = await rest('POST', `${base}/host/${path}`, 'host', body)
    assert.equal(response.status, 200, JSON.stringify(response.data))
    return response.data
  }
  const squadDoc = (squad) => ({ matchId, squadId: squad.squadId })
  const hubDoc = (hubId) => ({ matchId, hubId })
  for (let index = 0; index < 5; index++) {
    for (const suffix of ['a', 'b']) {
      const userId = `s${index}${suffix}`
      const joined = await rest('POST', `/api/matches/${joinCode}/join`, userId, { squadName: `s${index}`, displayName: userId })
      assert.equal(joined.status, 200, JSON.stringify(joined.data))
    }
  }
  assert.equal((await rest('POST', `${base}/host/start`, 's0a')).status, 403)
  const started = await host('start')
  const [chorA, chorB, chorC] = started.squads.filter(({ role }) => role === 'chor')
  const [policeA, policeB] = started.squads.filter(({ role }) => role === 'police')
  assert.ok(chorC && policeB)
  const side = (squad, suffix) => `${squad.name}${suffix}`
  let a = await player(side(chorA, 'a'), matchId)
  let b = await player(side(chorA, 'b'), matchId)
  let police = await player(side(policeA, 'a'), matchId)
  for (let i = 0; i < 2; i++) assert.equal((await scan(a, 'H1')).status, 'waiting_for_teammate')
  assert.equal((await state()).hubs[0].activeTimerCount, 0)
  assert.equal((await scan(b, 'H1')).status, 'steal_started')
  let timer = (await state()).hubs[0].activeTimers[0]
  assert.ok(Date.parse(timer.endsAt) - Date.now() > 13_000)
  console.log('PASS health, authenticated start, distinct duo quorum and 15-second steal timer')

  a.close(); b.close(); police.close()
  await stop()
  await boot()
  a = await player(side(chorA, 'a'), matchId)
  b = await player(side(chorA, 'b'), matchId)
  police = await player(side(policeA, 'a'), matchId)
  let policeClue = false
  police.on('private_clue', () => { policeClue = true })
  const event = once(a, 'private_clue', { signal: AbortSignal.timeout(18_000) })
  const [clue] = await event
  const afterSteal = (await state(side(chorA, 'a'))).squad
  assert.equal(afterSteal.unbankedCash, 300)
  assert.equal(afterSteal.hubCooldowns.H1, Date.parse(timer.endsAt) + 240_000)
  assert.equal(Date.parse(afterSteal.getawayUntil), Date.parse(timer.endsAt) + 10_000)
  assert.notEqual(clue.targetHubId, 'H1')
  assert.match(clue.pin, /^\d{4}$/)
  assert.equal((await state(side(chorA, 'b'))).squad.activeClue.pin, clue.pin)
  assert.equal(policeClue, false)
  assert.doesNotMatch(JSON.stringify(await state(side(policeA, 'a'))), /pin(Hash|Nonce|ExpiresAt)?"/)
  const wrongPin = clue.pin === '0000' ? '0001' : '0000'
  assert.equal((await scan(a, clue.targetHubId, wrongPin)).ok, false)
  assert.equal((await scan(a, clue.targetHubId, clue.pin)).status, 'waiting_for_teammate')
  assert.equal((await scan(b, clue.targetHubId, clue.pin)).status, 'deposit_started')
  timer = (await state()).hubs.find(({ hubId }) => hubId === clue.targetHubId).activeTimers[0]
  assert.ok(Date.parse(timer.endsAt) - Date.now() > 18_000)
  const banked = await until(async () => {
    const view = await state(side(chorA, 'a')); return view.squad.totalCash === 300 && view
  }, '20-second deposit', 23_000)
  assert.equal(banked.squad.stats.steals, 1)
  assert.equal(banked.squad.unbankedCash, 0)
  assert.equal(banked.hubs.find(({ hubId }) => hubId === clue.targetHubId).vaultPool, 300)
  assert.equal(banked.squad.activeClue, null)
  console.log('PASS restart recovery, private clues and PIN validation, cooldown/getaway, 20-second deposit and score')

  await host('reset-cooldowns')
  await host(`squads/${chorA.squadId}/solo-override`, { enabled: true })
  await host(`squads/${chorB.squadId}/solo-override`, { enabled: true })
  b.close()
  const secondChor = await player(side(chorB, 'a'), matchId)
  assert.equal((await scan(secondChor, 'H2')).status, 'steal_started')
  // Force only this fixture timer due so the race can be set up without another 15-second wait.
  await db.collection('hubs').updateOne(hubDoc('H2'), { $set: { 'activeTimers.0.endsAt': new Date(Date.now() - 1) } })
  await db.collection('matches').updateOne({ matchId }, { $set: { nextTickAt: new Date(0) } })
  const reserve = await until(async () => {
    const view = (await state(side(chorB, 'a'))).squad; return view.unbankedCash === 450 && view
  }, 'reserve payout')
  const storedClue = (await db.collection('squads').findOne(squadDoc(chorB))).activeClue
  await db.collection('squads').updateOne(squadDoc(chorB), { $set: { 'activeClue.targetHubId': 'H4' } })
  assert.equal((await scan(a, 'H4')).status, 'steal_started')
  assert.equal((await scan(secondChor, 'H4', reserve.activeClue.pin)).status, 'deposit_started')
  assert.equal((await state()).hubs[3].activeTimerCount, 2)
  const pa2 = await player(side(policeA, 'b'), matchId)
  const pb1 = await player(side(policeB, 'a'), matchId)
  const pb2 = await player(side(policeB, 'b'), matchId)
  assert.equal((await scan(police, 'H4')).status, 'waiting_for_teammate')
  assert.equal((await scan(pb1, 'H4')).status, 'waiting_for_teammate')
  const race = await Promise.all([scan(pa2, 'H4'), scan(pb2, 'H4')])
  assert.equal(race.filter(({ status }) => status === 'bust').length, 1, JSON.stringify(race))
  assert.ok(race.some(({ status }) => status === 'raid' || status === 'freeze'))
  const afterRace = await state()
  assert.equal(afterRace.hubs[3].activeTimerCount, 0)
  assert.equal(afterRace.squads.find(({ squadId }) => squadId === chorA.squadId).totalCash, 200)
  assert.equal(afterRace.squads.filter(({ role }) => role === 'police').reduce((sum, squad) => sum + squad.stats.busts, 0), 1)
  assert.ok(afterRace.squads.some((squad) => squad.stats.busts === 1 && squad.totalCash === 450))
  console.log('PASS disconnected solo override, reserve payout, parallel timers, one atomic police bust and ₹100 bait penalty')

  await host('reset-cooldowns')
  await db.collection('hubs').updateOne(hubDoc('H6'), { $set: { vaultPool: 750 } })
  assert.equal((await scan(police, 'H6')).status, 'waiting_for_teammate')
  assert.equal((await scan(pa2, 'H6')).status, 'raid')
  assert.equal((await state()).hubs[5].vaultPool, 350)
  assert.equal((await scan(police, 'H6')).status, 'waiting_for_teammate')
  assert.equal((await scan(pa2, 'H6')).status, 'freeze')
  assert.ok(Date.parse((await state(side(policeA, 'a'))).squad.freezeUntil) > Date.now() + 43_000)
  assert.equal((await scan(a, 'H3')).status, 'steal_started')
  await db.collection('squads').updateOne(squadDoc(chorB), { $set: { unbankedCash: 300, activeClue: { ...storedClue, targetHubId: 'H3' } } })
  assert.equal((await ack(pb1, 'report_issue', { hubId: 'H3', photo })).status, 'pending')
  const reported = await state()
  const report = reported.reports[0]
  assert.equal(reported.hubs[2].status, 'offline')
  assert.equal(report.status, 'pending')
  assert.equal(report.suspect, undefined)
  assert.notEqual((await state(side(chorB, 'a'))).squad.activeClue.targetHubId, 'H3')
  assert.equal((await state(side(chorB, 'a'))).reports[0].photoUrl, undefined)
  const photoResponse = await fetch(api + report.photoUrl, { headers: { 'x-dev-user-id': 'host' } })
  assert.equal(photoResponse.status, 200)
  assert.equal(Buffer.from(await photoResponse.arrayBuffer()).toString('base64'), photo.data)
  assert.equal((await fetch(api + report.photoUrl, { headers: { 'x-dev-user-id': side(policeB, 'a') } })).status, 403)
  await host(`reports/${report.id}/resolve`, { status: 'approved' })
  assert.equal((await state()).hubs[2].status, 'offline')
  assert.equal((await ack(pb1, 'report_issue', { hubId: 'H5', photo })).status, 'pending')
  assert.equal((await scan(secondChor, 'H5')).status, 'hub_restored')
  assert.equal((await state()).reports[0].status, 'false_report')
  assert.equal((await ack(pb1, 'report_issue', { hubId: 'H5', photo })).status, 'pending')
  const secondReport = (await state()).reports[0]
  await host(`reports/${secondReport.id}/resolve`, { status: 'rejected' })
  assert.equal((await state()).hubs[4].status, 'active')
  console.log('PASS capped vault raid, raid cooldown and police freeze, tamper exclusion/reroute, photo privacy and review paths')

  await host('halftime')
  const half2 = await state(side(chorB, 'a'))
  assert.equal(half2.status, 'half2')
  assert.equal(half2.squad.role, 'police')
  assert.equal(half2.squad.unbankedCash, 0)
  assert.deepEqual(half2.squad.hubCooldowns, {})
  assert.equal((await state(side(policeA, 'a'))).squad.freezeUntil, undefined)
  await db.collection('matches').updateOne({ matchId }, { $set: { phaseEndsAt: new Date(Date.now() + 30_000), nextTickAt: new Date(0) } })
  await until(async () => (await state()).hubs[5].isGolden, 'Golden Surge')
  const finalEvent = once(police, 'leaderboard_updated', { signal: AbortSignal.timeout(5_000) })
  await db.collection('matches').updateOne({ matchId }, { $set: { phaseEndsAt: new Date(0), nextTickAt: new Date(0) } })
  const [final] = await finalEvent
  assert.equal(final.final, true)
  assert.equal((await state()).status, 'ended')
  console.log('PASS halftime reset and role swap, Golden Surge and automatic final leaderboard')
}

test().catch((error) => { console.error(error, processOutput); process.exitCode = 1 }).finally(async () => {
  for (const socket of clients) socket.close()
  await stop()
  if (dbClient.topology?.isConnected()) await db.dropDatabase()
  await dbClient.close()
})
