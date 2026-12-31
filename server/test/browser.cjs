const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { chromium } = require('playwright')
const { fixture, testProcess, until } = require('./fixture.cjs')

const webPort = process.env.DUO_TEST_WEB_PORT ?? '37403'
const origin = `http://127.0.0.1:${webPort}`
const testFixture = fixture({ port: process.env.DUO_TEST_API_PORT ?? '37402', clientOrigin: origin })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const visibleText = (page, text, timeout) => page.getByText(text, { exact: true }).waitFor({ timeout })

async function scan(page, hub) {
  await button(page.locator('.simulator'), hub).click()
}

async function duoScan([first, second], hub, completedMessage) {
  await scan(first, hub)
  await visibleText(first, 'Waiting for your teammate to scan this hub.')
  await scan(second, hub)
  await visibleText(second, completedMessage)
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
  await duoScan(chor, 'H1', 'Steal timer started.')
  const clue = chor[0].locator('.clue')
  await clue.waitFor({ timeout: 22_000 })
  const clueText = await clue.innerText()
  const clueDetails = clueText.match(/Deposit at (H[1-6]).*PIN (\d{4})/)
  assert.ok(clueDetails, 'The Chor duo should see the clue hub and PIN')
  const [, target, pin] = clueDetails
  assert.equal(await chor[1].locator('.clue').innerText(), clueText)
  assert.equal(await police[0].getByLabel('Deposit PIN').count(), 0)
  await Promise.all(chor.map((page) => page.getByLabel('Deposit PIN').fill(pin)))
  await duoScan(chor, target, 'Deposit timer started.')
  await visibleText(chor[0].locator('.play-summary .cash'), '₹300', 27_000)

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
  await duoScan(police, target, 'Vault raided. ₹300 seized.')
  await visibleText(police[0].locator('.play-summary .cash'), '₹300')
  console.log('PASS browser steal, private clue, PIN deposit, bust and vault raid')

  const reportHub = chor[0].locator('#hub-H6')
  await button(reportHub, 'Report Hub Issue').click()
  const dialog = chor[0].getByRole('dialog')
  await button(dialog, 'Take photo').click()
  await button(dialog, 'Send to host').click()
  await visibleText(reportHub, 'Offline')
  const review = host.locator('.host-report').filter({ hasText: 'H6' })
  const photo = review.getByRole('img', { name: /Tamper evidence/ })
  await photo.waitFor()
  await until(() => photo.evaluate((image) => image.complete && image.naturalWidth > 0), 'decoded host photo')
  await button(review, 'Dismiss report').click()
  await visibleText(review, 'Dismissed')
  await visibleText(reportHub, 'Active')
  await visibleText(chor[0].locator('.play-summary .cash'), '₹150')
  console.log('PASS browser camera capture, host photo review and rejected-report penalty')

  await button(host, 'Start second half').click()
  await Promise.all(players.map((page, index) => visibleText(page.locator('.play-summary'), roles[index] === 'Chor' ? 'POLICE' : 'CHOR')))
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
  console.log('PASS browser halftime and automatic final standings')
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
