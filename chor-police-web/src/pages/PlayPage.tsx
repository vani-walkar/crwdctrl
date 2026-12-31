import { lazy, Suspense, useCallback, useState } from 'react'
import { Flag, QrCode, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { HubBadges, useClock } from '../components/HubBadges'
import { actionCountdowns, CountdownList, squadCountdowns, surgeCountdown } from '../components/MatchTimers'
import ReportIssueModal from '../components/ReportIssueModal'
import { useGame } from '../context/GameContext'
import { hubIds, money, remainingTime, type HubId } from '../lib/gameRules'
import { issueReportLabels } from '../lib/issueReports'

const QrScannerModal = lazy(() => import('../components/QrScannerModal'))
const CampusMap = lazy(() => import('../components/CampusMap'))

function DepositRiddle({ riddle, ready, submit }: { riddle: string; ready: boolean; submit: (answer: string) => Promise<void> }) {
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  async function solve() {
    setSending(true)
    setError('')
    try { await submit(answer) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not submit the answer.') }
    finally { setSending(false) }
  }

  return <form className="join-form" onSubmit={(event) => { event.preventDefault(); if (ready && answer && !sending) void solve() }}>
    <strong>Solve the riddle to reveal your deposit hub</strong>
    <p className="deposit-riddle" id="deposit-riddle">{riddle}</p>
    <label htmlFor="deposit-answer">Riddle answer</label>
    <input id="deposit-answer" inputMode="numeric" autoComplete="off" maxLength={16} value={answer}
      aria-describedby="deposit-riddle" onChange={(event) => setAnswer(event.target.value.replace(/[^\d]/g, ''))} />
    <button type="submit" className="button primary" disabled={!ready || !answer || sending}>Submit answer</button>
    {error && <p role="alert">{error}</p>}
  </form>
}

export default function PlayPage() {
  const { room, ready, hubs, message, scanHub, submitRiddle, reportIssue, issueReports, isDuoApi, serverTimeOffset } = useGame()
  const [scannerOpen, setScannerOpen] = useState(false)
  const [reportId, setReportId] = useState<HubId>()
  const [selected, setSelected] = useState<HubId>()
  const [scanning, setScanning] = useState(false)
  const now = useClock() + serverTimeOffset
  const reportHub = hubs.find((hub) => hub.id === reportId)
  const onSelectHub = useCallback((id: HubId) => {
    setSelected(id)
    document.getElementById(`hub-${id}`)?.scrollIntoView({ block: 'nearest' })
  }, [])

  if (!room?.role || !room.squad) {
    return <div className="page"><section className="card"><p>Join a squad to play.</p><Link to={room ? '/role' : '/'}>Go to lobby</Link></section></div>
  }
  const { activeClue, half, role, squad } = room
  const clueId = activeClue?.clueId
  const frozen = (squad.freezeUntil ?? 0) > now
  const canPlay = ready && room.status === 'started'
  const canScan = canPlay && !frozen && !scanning
  const pendingScan = Object.values(squad.pendingScans ?? {}).some((endsAt) => endsAt > now)
  const staleWait = message === 'Waiting for your teammate to scan this hub.' && squad.pendingScans && !pendingScan
  const staleFreeze = message === 'False scan. Your squad is frozen for 45 seconds.' && isDuoApi && !frozen

  async function scan(id: HubId) {
    setScanning(true)
    try { await scanHub(id) } finally { setScanning(false) }
  }

  return (
    <div className="page">
      <div className="page-title"><h1>Play</h1><p>{room.status === 'finished' ? 'Match complete' : `Half ${half} of 2 · ${remainingTime(room.deadline, now)} left`} · {squad.name}</p></div>
      <section className="card play-summary">
        <div><p className="eyebrow">Squad cash</p><strong className="cash">{money.format(squad.totalCash)}</strong></div>
        {isDuoApi && role === 'CHOR' && <div><p className="eyebrow">Unbanked</p><strong>{money.format(squad.unbankedCash ?? 0)}</strong></div>}
        <span className="pill squad">{role}</span>
      </section>
      {isDuoApi && room.status === 'started' && <CountdownList heading="Live timers" now={now} entries={[
        ...hubs.flatMap((hub) => actionCountdowns(hub)),
        ...squadCountdowns(squad),
        ...hubs.map((hub) => ({ label: `Raid cooldown at ${hub.id}`, endsAt: hub.raidCooldownUntil })),
        { label: activeClue?.targetHubId ? 'Deposit expires in' : 'Deposit riddle expires in',
          endsAt: activeClue?.pinExpiresAt ? Date.parse(activeClue.pinExpiresAt) : undefined },
        surgeCountdown(room.goldenSurgeStartsAt, room.deadline, now),
      ]} />}
      {room.status === 'finished' && <Link className="button primary" to="/leaderboard">View final standings</Link>}
      {activeClue?.targetHubId && <div className="clue"><Flag size={19} aria-hidden="true" />
        <strong>{activeClue.clueText ?? `Active clue · Head to ${activeClue.targetHubId}`}</strong>
      </div>}
      {clueId && activeClue?.riddle && !activeClue.targetHubId && <section className="card">
        <DepositRiddle key={clueId} riddle={activeClue.riddle} ready={canPlay}
          submit={(answer) => submitRiddle(clueId, answer)} />
      </section>}
      {isDuoApi && (squad.unbankedCash ?? 0) > 0 && !activeClue && <p className="notice">Waiting for a deposit hub to reopen.</p>}
      {(!isDuoApi || hubs.some(({ coordinates }) => coordinates)) && (
        <Suspense fallback={<p role="status">Loading campus map…</p>}>
          <CampusMap hubs={hubs} role={role} targetHubId={activeClue?.targetHubId} onSelectHub={onSelectHub} configuredOnly={isDuoApi} />
        </Suspense>
      )}
      <section className="card scan-card">
        {frozen && <p className="notice">Scanner frozen for {remainingTime(squad.freezeUntil, now)}</p>}
        {!isDuoApi && (squad.getawayUntil ?? 0) > now && <p className="notice" role="status">Getaway · {remainingTime(squad.getawayUntil, now)}</p>}
        <button className="button primary" disabled={!canScan} onClick={() => setScannerOpen(true)}><QrCode size={21} /> Scan hub QR</button>
        {import.meta.env.DEV && canPlay && <><p className="eyebrow">Simulate a scan</p>
        <div className="simulator">
          {hubIds.map((id) => <button key={id} className="button secondary" disabled={!canScan} onClick={() => void scan(id)}>{id}</button>)}
        </div></>}
        {message && !staleWait && !staleFreeze && <p className="notice" role="status">{message}</p>}
      </section>
      <section className="hub-list">
        <h2>Campus hubs</h2>
        {hubs.map((hub) => {
          const latestReport = issueReports.find((report) => report.hubId === hub.id)
          return (
            <article className={selected === hub.id ? 'card hub-card current' : 'card hub-card'} id={`hub-${hub.id}`} key={hub.id}>
              <div className="section-heading">
                <h3>{hub.id} · {hub.name}</h3>
                {hub.vaultPool > 0 && <strong>{money.format(hub.vaultPool)}</strong>}
              </div>
              <HubBadges hub={hub} now={now} />
              <CountdownList now={now} entries={[
                ...actionCountdowns(hub),
                { label: 'Squad cooldown', endsAt: squad.hubCooldowns?.[hub.id] },
                { label: 'Report verification window', endsAt: latestReport?.verificationEndsAt },
              ]} />
              {latestReport && <p className="muted" role="status">Latest report · {issueReportLabels[latestReport.status]}</p>}
              <button className="text-button" disabled={!canPlay} onClick={() => setReportId(hub.id)}>
                <TriangleAlert size={16} aria-hidden="true" /> Report Hub Issue
              </button>
            </article>
          )
        })}
      </section>
      {scannerOpen && canScan && (
        <Suspense fallback={<p className="notice" role="status">Loading QR scanner…</p>}>
          <QrScannerModal onClose={() => setScannerOpen(false)} onScan={(id) => {
            void scan(id)
            setScannerOpen(false)
          }} />
        </Suspense>
      )}
      {reportHub && <ReportIssueModal hub={reportHub} onClose={() => setReportId(undefined)}
        onSubmit={(photo) => reportIssue(reportHub.id, photo)} />}
    </div>
  )
}
