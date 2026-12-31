const assert = require('node:assert/strict')
const { once } = require('node:events')
const { io } = require('../../chor-police-web/node_modules/socket.io-client')
const { fixture, until } = require('./fixture.cjs')
const { solveRiddle } = require('./solve-riddle.cjs')

const hubs = Array.from({ length: 6 }, (_, index) => ({
  hubId: `H${index + 1}`, name: `Fixture ${index + 1}`, zone: 'Test campus', golden: index === 5, isReserve: index === 1,
  coordinates: { latitude: 19 + index / 1000, longitude: 72 + index / 1000 },
}))
const testFixture = fixture({ campusHubs: JSON.stringify(hubs) })
const { url: api, db } = testFixture
const json = { 'content-type': 'application/json' }
const clients = []
const photo = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVJkAAAAASUVORK5CYII=' }
let processUnderTest

async function rest(method, path, userId, body) {
  const response = await fetch(api + path, {
    method, headers: { ...json, 'x-dev-user-id': userId }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5_000),
  })
  return { status: response.status, data: await response.json() }
}

async function stop() {
  await processUnderTest?.stop()
}

async function boot() {
  processUnderTest = testFixture.startApi()
  await processUnderTest.ready()
}

async function player(userId, matchId) {
  const socket = io(api, { auth: { devUserId: userId }, transports: ['polling'], reconnection: false, timeout: 5_000 })
  clients.push(socket)
  await once(socket, 'connect', { signal: AbortSignal.timeout(5_000) })
  assert.equal((await ack(socket, 'join_match', { matchId })).ok, true)
  return socket
}
const ack = (socket, event, payload) => socket.timeout(7_000).emitWithAck(event, payload)
const scan = (socket, hubId) => ack(socket, 'scan_hub', { hubId })
const submit = (socket, clue, answer = solveRiddle(clue.riddle)) => ack(socket, 'solve_clue', { clueId: clue.clueId, answer })
const hubGap = (first, second) => Math.abs(Number(first[1]) - Number(second[1]))

async function testTamperRegressions() {
  const created = await rest('POST', '/api/matches', 'host')
  assert.equal(created.status, 201)
  const { matchId, joinCode } = created.data
  const base = `/api/matches/${matchId}`
  const state = async (userId = 'host') => {
    const result = await rest('GET', `${base}/state`, userId)
    assert.equal(result.status, 200)
    return result.data
  }
  const host = async (action, body, expected = 200) => {
    const result = await rest('POST', `${base}/host/${action}`, 'host', body)
    assert.equal(result.status, expected, JSON.stringify(result.data))
    return result.data
  }
  const hubDoc = (hubId) => ({ matchId, hubId })
  const hubView = async (hubId) => (await state()).hubs.find((hub) => hub.hubId === hubId)
  const tick = () => db.collection('matches').updateOne({ matchId }, { $set: { nextTickAt: new Date(0) } })
  async function finishTimer(hubId) {
    const result = await db.collection('hubs').updateOne({ ...hubDoc(hubId), 'activeTimers.0': { $exists: true } },
      { $set: { 'activeTimers.0.endsAt': new Date(1) } })
    assert.equal(result.matchedCount, 1)
    await tick()
  }
  async function makeReport(socket, hubId) {
    assert.equal((await ack(socket, 'report_issue', { hubId, photo })).status, 'pending')
    return (await state()).reports.find((report) => report.hubId === hubId && report.status === 'pending').id
  }
  const resolve = (reportId, status, expected) => host(`reports/${reportId}/resolve`, { status }, expected)

  await db.collection('hubs').updateMany({ matchId, hubId: { $nin: ['H1', 'H5'] } }, { $set: { status: 'offline' } })
  for (const team of ['repair-one', 'repair-two']) {
    for (const side of ['a', 'b']) {
      const userId = `${team}-${side}`
      const result = await rest('POST', `/api/matches/${joinCode}/join`, userId, { displayName: userId, squadName: team })
      assert.equal(result.status, 200)
    }
  }
  const started = await host('start')
  const chor = started.squads.find(({ role }) => role === 'chor')
  const police = started.squads.find(({ role }) => role === 'police')
  const [firstChor, secondChor, firstPolice] = await Promise.all(
    [chor.members[0], chor.members[1], police.members[0]].map(({ displayName }) => player(displayName, matchId)))
  const chorState = async () => (await state(chor.members[0].displayName)).squad
  async function scanChor(hubId, completed) {
    assert.equal((await scan(firstChor, hubId)).status, 'waiting_for_teammate')
    assert.equal((await scan(secondChor, hubId)).status, completed)
  }

  assert.equal((await scan(firstChor, 'H1')).status, 'waiting_for_teammate')
  const initialReport = await makeReport(firstPolice, 'H1')
  assert.deepEqual((await chorState()).pendingScans, {})
  assert.equal((await scan(secondChor, 'H1')).status, 'waiting_for_teammate')
  assert.equal((await state()).reports.find(({ id }) => id === initialReport).status, 'pending')
  assert.equal((await scan(firstChor, 'H1')).status, 'hub_restored')
  assert.equal((await state()).reports.find(({ id }) => id === initialReport).status, 'false_report')
  console.log('PASS report verification uses two fresh scans for the current report')

  await scanChor('H1', 'steal_started')
  const [oldTimer] = (await hubView('H1')).activeTimers
  const stealReport = await makeReport(firstPolice, 'H1')
  assert.equal((await hubView('H1')).activeTimerCount, 0)
  assert.match((await host('hubs/H1/reopen', undefined, 409)).error, /pending report/i)
  await resolve(stealReport, 'approved')
  assert.equal((await state()).hasPlayableHubPair, false)
  // Also cover timers left behind in matches created before this fix.
  await db.collection('hubs').updateOne(hubDoc('H1'), { $set: { activeTimers: [{ ...oldTimer, endsAt: new Date(1) }] } })
  await tick()
  await until(async () => (await hubView('H1')).activeTimerCount === 0, 'discarding a legacy offline timer')
  assert.equal((await chorState()).unbankedCash, 0)
  assert.equal((await rest('POST', `${base}/host/hubs/H1/reopen`, chor.members[0].displayName)).status, 403)
  const reopened = await host('hubs/H1/reopen')
  assert.equal(reopened.hasPlayableHubPair, true)
  assert.equal(reopened.reports.find(({ id }) => id === stealReport).status, 'approved')
  await scanChor('H1', 'steal_started')
  await finishTimer('H1')
  const clue = await until(async () => (await chorState()).activeClue, 'a clue after reopening')
  assert.equal((await submit(firstChor, clue)).status, 'riddle_solved')
  await scanChor('H5', 'deposit_started')
  const depositReport = await makeReport(firstPolice, 'H5')
  const offlineVault = await hubView('H5')
  assert.equal(offlineVault.activeTimerCount, 0)
  assert.equal(offlineVault.vaultPool, 0)
  assert.equal((await chorState()).totalCash, 0)
  assert.equal((await chorState()).unbankedCash, 300)
  assert.equal((await chorState()).activeClue, null)
  await resolve(depositReport, 'approved')
  assert.equal((await host('hubs/H5/reopen')).hasPlayableHubPair, true)
  const restored = (await chorState()).activeClue
  assert.ok(restored && restored.clueId !== clue.clueId)
  assert.equal((await submit(firstChor, restored)).status, 'riddle_solved')
  await scanChor('H5', 'deposit_started')
  await finishTimer('H5')
  await until(async () => (await chorState()).totalCash === 300, 'banking after restoring the repaired hub')
  console.log('PASS offline steals and deposits cancel, repaired hubs restore valid routes, and held cash can still be banked')

  const lateReport = await makeReport(firstChor, 'H1')
  await host('halftime')
  await db.collection('matches').updateOne({ matchId }, {
    $set: { phaseEndsAt: new Date(Date.now() - 1), nextTickAt: new Date(Date.now() + 60_000) },
  })
  assert.match((await resolve(lateReport, 'rejected', 409)).error, /full time/i)
  await tick()
  await until(async () => (await state()).status === 'ended', 'locked final standings')
  await resolve(lateReport, 'approved', 409)
  await resolve(lateReport, 'rejected', 409)
  const ended = await state()
  assert.equal(ended.squads.find(({ squadId }) => squadId === chor.squadId).totalCash, 300)
  assert.equal(ended.reports.find(({ id }) => id === lateReport).status, 'pending')
  console.log('PASS full-time review lock preserves final scores even when the deadline passes before the ticker runs')
}

async function testRiddles() {
  const { renderRiddle, riddleTemplates } = require('../dist/config/riddles.js')
  assert.ok(riddleTemplates.length >= 10)
  const bank = new Set()
  for (const { hubId } of hubs) {
    for (let round = 0; round < 3; round++) {
      for (const index of riddleTemplates.keys()) {
        const { question, answer } = renderRiddle(hubId, index, round)
        assert.equal(solveRiddle(question), answer)
        assert.ok(!bank.has(question), `Repeated question for ${hubId}`)
        bank.add(question)
      }
    }
  }

  const userId = 'riddle-player'
  async function createRoom() {
    const created = await rest('POST', '/api/matches', 'host')
    assert.equal(created.status, 201)
    const { matchId, joinCode } = created.data
    const joined = await rest('POST', `/api/matches/${joinCode}/join`, userId, { squadName: 'Riddle team', displayName: userId })
    assert.equal(joined.status, 200)
    const { squadId } = joined.data.squad
    await db.collection('hubs').updateMany({ matchId, hubId: { $nin: ['H1', 'H3'] } }, { $set: { status: 'offline' } })
    await db.collection('squads').updateOne({ matchId, squadId }, { $set: { role: 'chor' } })
    await db.collection('matches').updateOne({ matchId }, {
      $set: { status: 'half1', startedAt: new Date(), phaseEndsAt: new Date(Date.now() + 180_000), nextTickAt: new Date(Date.now() + 180_000) },
    })
    return { matchId, squadId }
  }
  async function readClue({ matchId }) {
    const result = await rest('GET', `/api/matches/${matchId}/state`, userId)
    assert.equal(result.status, 200)
    return result.data.squad.activeClue
  }
  async function issue(room) {
    const { matchId, squadId } = room
    const previous = await readClue(room)
    await db.collection('hubs').updateOne({ matchId, hubId: 'H1' }, {
      $set: { activeTimers: [{ timerId: 'test-riddle-steal', squadId, kind: 'steal', endsAt: new Date(1), payoutPreview: 300 }] },
    })
    await db.collection('matches').updateOne({ matchId }, { $set: { nextTickAt: new Date(0) } })
    return until(async () => {
      const current = await readClue(room)
      return current?.riddle && current.riddle !== previous?.riddle && current
    }, 'a fresh riddle for the steal at H1')
  }

  const first = await createRoom()
  const second = await createRoom()
  const firstSocket = await player(userId, first.matchId)
  await db.collection('hubs').updateOne({ matchId: first.matchId, hubId: 'H3' }, { $set: { status: 'offline' } })
  await db.collection('hubs').updateOne({ matchId: first.matchId, hubId: 'H2' }, { $set: { status: 'active' } })
  assert.match((await scan(firstSocket, 'H1')).error, /at least two hub numbers away/)
  await db.collection('hubs').updateOne({ matchId: first.matchId, hubId: 'H3' }, { $set: { status: 'active' } })
  const dealt = await Promise.all([issue(first), issue(second)])
  for (let index = 0; index < riddleTemplates.length; index++) dealt.push(await issue(first))
  await db.collection('squads').updateOne(first, { $unset: { 'activeClue.clueId': '' }, $set: { 'activeClue.targetHubId': 'H2' } })
  await stop()
  await boot()
  const migrated = await readClue(first)
  assert.ok(migrated.riddle)
  dealt.push(migrated, await issue(second))
  assert.ok(dealt.every(({ targetHubId, riddle }) => targetHubId === undefined && bank.has(riddle)))
  assert.equal(new Set(dealt.map(({ riddle }) => riddle)).size, dealt.length)
  const resumed = await player(userId, first.matchId)
  assert.equal((await submit(resumed, migrated)).status, 'riddle_solved')
  assert.equal((await readClue(first)).targetHubId, 'H3')
  console.log('PASS no adjacent deposit, hidden targets across matches, no repeats across restarts, and legacy clue upgrade')
}

async function test() {
  await testFixture.connect()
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
  assert.ok((await state(side(chorA, 'b'))).squad.pendingScans.H1 > Date.now())
  assert.deepEqual((await state(side(policeA, 'a'))).squad.pendingScans, {})
  assert.equal((await scan(b, 'H1')).status, 'steal_started')
  assert.deepEqual((await state(side(chorA, 'a'))).squad.pendingScans, {})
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
  assert.doesNotMatch(clue.riddle, /\bH[1-6]\b/)
  assert.deepEqual((await state(side(chorA, 'b'))).squad.activeClue, clue)
  assert.deepEqual(Object.keys(clue).sort(), ['clueId', 'pinExpiresAt', 'riddle'])
  assert.equal(policeClue, false)
  for (const viewer of ['host', side(policeA, 'a'), side(chorB, 'a')]) {
    assert.doesNotMatch(JSON.stringify(await state(viewer)), /"(?:activeClue|riddle|pin|pinHash|pinNonce)":(?!null)/)
  }
  assert.match((await scan(a, 'H3')).error, /Solve the riddle/)
  const wrongAnswer = String(BigInt(solveRiddle(clue.riddle)) + 1n)
  assert.equal((await submit(a, clue, wrongAnswer)).ok, false)
  assert.equal((await state(side(chorA, 'a'))).squad.activeClue.targetHubId, undefined)
  assert.equal((await submit(police, clue)).ok, false)
  assert.equal((await submit(a, clue)).status, 'riddle_solved')
  const revealed = (await state(side(chorA, 'b'))).squad.activeClue
  const depositHub = revealed.targetHubId
  assert.ok(hubGap('H1', depositHub) >= 2)
  assert.equal((await scan(a, 'H1')).ok, false)
  assert.equal((await scan(a, depositHub)).status, 'waiting_for_teammate')
  assert.equal((await scan(b, depositHub)).status, 'deposit_started')
  timer = (await state()).hubs.find(({ hubId }) => hubId === depositHub).activeTimers[0]
  assert.ok(Date.parse(timer.endsAt) - Date.now() > 18_000)
  const banked = await until(async () => {
    const view = await state(side(chorA, 'a')); return view.squad.totalCash === 300 && view
  }, '20-second deposit', 23_000)
  assert.equal(banked.squad.stats.steals, 1)
  assert.equal(banked.squad.unbankedCash, 0)
  assert.equal(banked.hubs.find(({ hubId }) => hubId === depositHub).vaultPool, 300)
  assert.equal(banked.squad.activeClue, null)
  console.log('PASS restart recovery, riddle privacy, answer validation, cooldown/getaway and deposit score')

  await host('reset-cooldowns')
  await host(`squads/${chorA.squadId}/solo-override`, { enabled: true })
  await host(`squads/${chorB.squadId}/solo-override`, { enabled: true })
  b.close()
  const secondChor = await player(side(chorB, 'a'), matchId)
  await db.collection('hubs').updateMany({ matchId, hubId: { $nin: ['H2', 'H4'] } }, { $set: { status: 'offline' } })
  assert.equal((await scan(secondChor, 'H2')).status, 'steal_started')
  // Force only this fixture timer due so the race can be set up without another 15-second wait.
  await db.collection('hubs').updateOne(hubDoc('H2'), { $set: { 'activeTimers.0.endsAt': new Date(Date.now() - 1) } })
  await db.collection('matches').updateOne({ matchId }, { $set: { nextTickAt: new Date(0) } })
  const reserve = await until(async () => {
    const view = (await state(side(chorB, 'a'))).squad; return view.unbankedCash === 450 && view
  }, 'reserve payout')
  await db.collection('hubs').updateMany({ matchId, hubId: { $nin: ['H2', 'H4'] } }, { $set: { status: 'active' } })
  const storedClue = (await db.collection('squads').findOne(squadDoc(chorB))).activeClue
  assert.equal((await submit(secondChor, reserve.activeClue)).status, 'riddle_solved')
  assert.equal((await state(side(chorB, 'a'))).squad.activeClue.targetHubId, 'H4')
  assert.equal((await scan(a, 'H4')).status, 'steal_started')
  assert.equal((await scan(secondChor, 'H4')).status, 'deposit_started')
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
  await db.collection('squads').updateOne(squadDoc(chorB), {
    $set: { unbankedCash: 300, getawayHubId: 'H1', activeClue: { ...storedClue, targetHubId: 'H3' } },
  })
  assert.equal((await ack(pb1, 'report_issue', { hubId: 'H3', photo })).status, 'pending')
  const reported = await state()
  const report = reported.reports[0]
  assert.equal(reported.hubs[2].status, 'offline')
  assert.equal(report.status, 'pending')
  assert.equal(report.suspect, undefined)
  const rerouted = (await state(side(chorB, 'a'))).squad.activeClue
  assert.equal(rerouted.targetHubId, undefined)
  assert.notEqual(rerouted.riddle, reserve.activeClue.riddle)
  assert.equal((await submit(secondChor, reserve.activeClue)).ok, false)
  assert.equal((await submit(secondChor, rerouted)).status, 'riddle_solved')
  const reroutedTarget = (await state(side(chorB, 'a'))).squad.activeClue.targetHubId
  assert.notEqual(reroutedTarget, 'H3')
  assert.ok(hubGap('H1', reroutedTarget) >= 2)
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

  assert.equal((await scan(pb1, 'H1')).status, 'waiting_for_teammate')
  // Let the next scan advance the half before the ticker sees the expired deadline.
  await db.collection('matches').updateOne({ matchId }, {
    $set: { phaseEndsAt: new Date(Date.now() - 1), nextTickAt: new Date(Date.now() + 60_000) },
  })
  assert.equal((await scan(pb2, 'H1')).status, 'waiting_for_teammate')
  assert.equal((await scan(pb1, 'H1')).status, 'steal_started')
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
  console.log('PASS halftime reset, role swap and fresh duo quorum, Golden Surge and automatic final leaderboard')
  await testTamperRegressions()
  await testRiddles()
}

test().catch((error) => { console.error(error, processUnderTest?.output); process.exitCode = 1 }).finally(async () => {
  for (const socket of clients) socket.close()
  await stop()
  await testFixture.close()
})
