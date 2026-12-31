const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { chromium } = require('playwright')
const { fixture, testProcess, until } = require('./fixture.cjs')
const { solveRiddle } = require('./solve-riddle.cjs')

const webPort = process.env.DUO_TEST_WEB_PORT ?? '37403'
const origin = `http://127.0.0.1:${webPort}`
const testFixture = fixture({ port: process.env.DUO_TEST_API_PORT ?? '37402', clientOrigin: origin })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const visibleText = (page, text, timeout) => page.getByText(text, { exact: true }).waitFor({ timeout })
const liveTimer = (page, name) => page.getByRole('region', { name: 'Live timers' }).getByRole('timer', { name, exact: true })

async function scan(page, hub) {
  await button(page.locator('.simulator'), hub).click()
}

async function submitPhoto(page, hubId) {
  const hub = page.locator(`#hub-${hubId}`)
  await button(hub, 'Report Hub Issue').click()
  const dialog = page.getByRole('dialog')
  await button(dialog, 'Take photo').click()
  await button(dialog, 'Send to host').click()
  await visibleText(hub, 'Offline')
  return hub
}

async function duoScan([first, second], hub, completedMessage) {
  await scan(first, hub)
  await visibleText(first, 'Waiting for your teammate to scan this hub.')
  const window = `Teammate scan window at ${hub}`
  await liveTimer(second, window).waitFor()
  await scan(second, hub)
  await visibleText(second, completedMessage)
  await liveTimer(first, window).waitFor({ state: 'hidden' })
}

async function player(browser, code, name, squad) {
  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(`${origin}/?code=${code}`)
  await page.getByLabel('Player name').fill(name)
  await page.getByLabel('Squad name').fill(squad)
  await button(page, 'Join game').click()
  await visibleText(page, 'Waiting for the host to start the match.')
  return page
}

async function playMatch(browser, restartApi) {
  const host = await browser.newPage()
  host.setDefaultTimeout(10_000)
  await host.goto(`${origin}/host`)
  await button(host, 'Create room').click()
  const roomTitle = await host.getByRole('heading', { name: /^Room [A-Z0-9]{6}$/ }).innerText()
  const code = roomTitle.slice(-6)
  const startMatch = button(host, 'Start match')
  assert.equal(await host.locator('.host-hubs li').count(), 6)
  assert.equal(await startMatch.isDisabled(), true)

  const oneA = await player(browser, code, 'Asha', 'Team One')
  const oneB = await player(browser, code, 'Aman', 'Team One')
  const twoA = await player(browser, code, 'Reva', 'Team Two')
  const twoB = await player(browser, code, 'Ravi', 'Team Two')
  const players = [oneA, oneB, twoA, twoB]
  await host.getByText(/Team One.*2\/2/).waitFor()
  await host.getByText(/Team Two.*2\/2/).waitFor()
  await startMatch.click()
  const roles = await Promise.all(players.map((page) => page.getByRole('heading', { name: /^(Chor|Police)$/ }).innerText()))
  assert.equal(roles[0], roles[1])
  assert.equal(roles[2], roles[3])
  assert.deepEqual([...new Set(roles)].sort(), ['Chor', 'Police'])
  await oneA.reload()
  await heading(oneA, roles[0]).waitFor()
  await Promise.all(players.map((page) => page.getByRole('link', { name: 'Continue to play' }).click()))
  console.log('PASS browser lobby, start gate, live team membership, roles and reload recovery')

  const chor = roles[0] === 'Chor' ? [oneA, oneB] : [twoA, twoB]
  const police = roles[0] === 'Police' ? [oneA, oneB] : [twoA, twoB]
  const policeName = roles[0] === 'Police' ? 'Team One' : 'Team Two'
  const chorName = roles[0] === 'Chor' ? 'Team One' : 'Team Two'
  await liveTimer(chor[0], 'Golden Surge starts in').waitFor()
  await duoScan(chor, 'H1', 'Steal timer started.')
  const steal = liveTimer(chor[0], 'Steal at H1')
  const initial = await steal.innerText()
  assert.match(initial, /^0:(?:0[1-9]|1[0-5])$/)
  await host.locator('#host-hub-H1').getByRole('timer', { name: `Steal at H1 (${chorName})`, exact: true }).waitFor()
  assert.equal(await liveTimer(police[0], 'Steal at H1').count(), 0)
  await until(async () => (await steal.innerText()) !== initial, 'the steal countdown to change')
  const riddle = chor[0].locator('.deposit-riddle')
  await riddle.waitFor({ timeout: 22_000 })
  const question = await riddle.innerText()
  assert.equal(await chor[1].locator('.deposit-riddle').innerText(), question)
  assert.doesNotMatch(question, /\bH[1-6]\b/)
  assert.equal(await chor[0].locator('.clue').count(), 0)
  assert.equal(await chor[1].locator('.clue').count(), 0)
  assert.equal(await police[0].locator('.deposit-riddle').count(), 0)
  await liveTimer(chor[0], 'Getaway at H1').waitFor()
  await liveTimer(chor[0], 'Squad cooldown at H1').waitFor()
  await liveTimer(chor[0], 'Deposit riddle expires in').waitFor()
  const answer = solveRiddle(question)
  const input = chor[0].getByLabel('Riddle answer')
  await input.fill(String(BigInt(answer) + 1n))
  await button(chor[0], 'Submit answer').click()
  await visibleText(chor[0], 'That answer is incorrect. Try again.')
  assert.equal(await chor[0].locator('.clue').count(), 0)
  await input.fill(answer)
  await button(chor[0], 'Submit answer').click()
  const clueText = await chor[0].locator('.clue').innerText()
  const clueDetails = clueText.match(/Deposit at (H[3-6])/)
  assert.ok(clueDetails, 'A steal at H1 should unlock a deposit between H3 and H6')
  const [, target] = clueDetails
  assert.equal(await chor[1].locator('.clue').innerText(), clueText)
  assert.equal(await police[0].locator('.clue').count(), 0)
  await duoScan(chor, target, 'Deposit timer started.')
  await liveTimer(chor[0], `Deposit at ${target}`).waitFor()
  await visibleText(chor[0].locator('.play-summary .cash'), '₹300', 27_000)
  await liveTimer(chor[0], `Squad cooldown at ${target}`).waitFor()

  const scanner = button(chor[0], 'Scan hub QR')
  await until(() => scanner.isEnabled(), 'scanner before the restart')
  await restartApi(() => until(() => scanner.isDisabled(), 'scanner disabled during disconnect'))
  await until(() => scanner.isEnabled(), 'scanner after the reconnect')
  await visibleText(chor[0].locator('.play-summary .cash'), '₹300')
  console.log('PASS browser reconnect and score recovery after an API outage')

  const nextHub = ['H2', 'H3'].find((hub) => hub !== target)
  await duoScan(chor, nextHub, 'Steal timer started.')
  await duoScan(police, nextHub, `Bust at ${nextHub}. ₹0 seized.`)
  await visibleText(chor[0].locator('.play-summary .cash'), '₹200')
  await liveTimer(police[0], 'Repeat bust cooldown').waitFor()
  await duoScan(police, target, 'Vault raided. ₹300 seized.')
  await visibleText(police[0].locator('.play-summary .cash'), '₹300')
  await liveTimer(police[0], `Raid cooldown at ${target}`).waitFor()
  await duoScan(police, target, 'False scan. Your squad is frozen for 45 seconds.')
  await liveTimer(police[0], 'Scanner frozen').waitFor()
  console.log('PASS browser steal, private riddle, hidden destination until correct answer, spaced deposit, bust and vault raid')

  const reportHub = await submitPhoto(chor[0], 'H6')
  const review = host.locator('.host-report').filter({ hasText: 'H6' })
  await review.getByRole('timer', { name: 'Report verification window' }).waitFor()
  await reportHub.getByRole('timer', { name: 'Report verification window' }).waitFor()
  const photo = review.getByRole('img', { name: /Tamper evidence/ })
  await photo.waitFor()
  await until(() => photo.evaluate((image) => image.complete && image.naturalWidth > 0), 'decoded host photo')
  await button(review, 'Dismiss report').click()
  await visibleText(review, 'Dismissed')
  await visibleText(reportHub, 'Active')
  await visibleText(chor[0].locator('.play-summary .cash'), '₹150')
  console.log('PASS browser camera capture, host photo review and rejected-report penalty')

  const repairedId = ['H2', 'H3', 'H4', 'H5'].find((hub) => hub !== target && hub !== nextHub)
  const repairedHub = await submitPhoto(chor[0], repairedId)
  const repairReview = host.locator('.host-report').filter({ hasText: repairedId })
  const reopen = button(host.locator(`#host-hub-${repairedId}`), 'Reopen repaired hub')
  await visibleText(repairReview, 'Pending review')
  assert.equal(await reopen.count(), 0)
  await button(repairReview, 'Confirm tampering').click()
  await reopen.click()
  await visibleText(repairedHub, 'Active')
  await submitPhoto(chor[0], repairedId)
  const pendingReview = repairReview.filter({ has: host.getByText('Pending review', { exact: true }) })
  await button(pendingReview, 'Dismiss report').waitFor()

  await button(host, 'Start second half').click()
  await Promise.all(players.map((page, index) => visibleText(page.locator('.play-summary'), roles[index] === 'Chor' ? 'POLICE' : 'CHOR')))
  await liveTimer(police[0], 'Scanner frozen').waitFor({ state: 'hidden' })
  await liveTimer(police[0], `Raid cooldown at ${target}`).waitFor({ state: 'hidden' })
  const matchId = await host.evaluate((api) => sessionStorage.getItem(`chor-police-duo:${api}`), testFixture.url)
  assert.ok(matchId)
  // Advance the test clock to full time through the persisted deadline and let the real ticker finish the match.
  const { matchedCount } = await testFixture.db.collection('matches').updateOne({ matchId, status: 'half2' }, {
    $set: { phaseEndsAt: new Date(0), nextTickAt: new Date(0) },
  })
  assert.equal(matchedCount, 1)
  await police[0].getByRole('link', { name: 'View final standings' }).click()
  await heading(police[0], 'Final standings').waitFor()
  await police[0].getByText(new RegExp(`Winner.*${policeName}`)).waitFor()
  await visibleText(pendingReview, 'Review closed at full time.')
  assert.equal(await button(pendingReview, 'Dismiss report').count(), 0)
  console.log('PASS browser repaired-hub control, halftime, automatic final standings and full-time review lock')
}

async function main() {
  let api
  let web
  let browser
  try {
    await testFixture.connect()
    api = testFixture.startApi()
    await api.ready()
    web = testProcess({
      cwd: resolve(__dirname, '../../chor-police-web'),
      args: ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', webPort, '--strictPort'],
      env: { NODE_ENV: 'development', VITE_SOCKET_URL: testFixture.url, VITE_FIREBASE_API_KEY: '' },
      url: origin, description: 'Vite web app',
    })
    await web.ready()
    browser = await chromium.launch({
      channel: process.env.DUO_TEST_BROWSER_CHANNEL || undefined,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    })
    await playMatch(browser, async (whileOffline) => {
      await api.stop()
      await whileOffline()
      api = testFixture.startApi()
      await api.ready()
    })
  } finally {
    try {
      await browser?.close()
    } finally {
      await Promise.all([web?.stop(), api?.stop()])
      await testFixture.close()
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
