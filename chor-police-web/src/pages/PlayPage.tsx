import { lazy, Suspense, useCallback, useState } from 'react'
import { Flag, QrCode, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { HubBadges, useClock } from '../components/HubBadges'
import ReportIssueModal from '../components/ReportIssueModal'
import { useGame } from '../context/GameContext'
import { hubIds, money, remainingTime, type HubId } from '../lib/gameRules'
import { issueReportLabels } from '../lib/issueReports'

const QrScannerModal = lazy(() => import('../components/QrScannerModal'))
const CampusMap = lazy(() => import('../components/CampusMap'))

export default function PlayPage() {
  const { room, ready, hubs, message, scanHub, reportIssue, issueReports, isDuoApi, serverTimeOffset } = useGame()
  const [scannerOpen, setScannerOpen] = useState(false)
  const [reportId, setReportId] = useState<HubId>()
  const [selected, setSelected] = useState<HubId>()
  const [pinInput, setPinInput] = useState<{ clue?: string; value: string }>({ value: '' })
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
  const clueKey = activeClue ? `${activeClue.targetHubId}:${activeClue.pin}:${activeClue.pinExpiresAt}` : undefined
  const pin = pinInput.clue === clueKey ? pinInput.value : ''
  const frozen = (squad.freezeUntil ?? 0) > now
  const canPlay = ready && room.status === 'started'
  const canScan = canPlay && !frozen && !scanning

  async function scan(id: HubId) {
    setScanning(true)
    try { await scanHub(id, pin || undefined) } finally { setScanning(false) }
  }

  return (
    <div className="page">
      <div className="page-title"><h1>Play</h1><p>{room.status === 'finished' ? 'Match complete' : `Half ${half} of 2 · ${remainingTime(room.deadline, now)} left`} · {squad.name}</p></div>
      <section className="card play-summary">
        <div><p className="eyebrow">Squad cash</p><strong className="cash">{money.format(squad.totalCash)}</strong></div>
        {isDuoApi && role === 'CHOR' && <div><p className="eyebrow">Unbanked</p><strong>{money.format(squad.unbankedCash ?? 0)}</strong></div>}
        <span className="pill squad">{role}</span>
      </section>
      {room.status === 'finished' && <Link className="button primary" to="/leaderboard">View final standings</Link>}
      {activeClue && <div className="clue"><Flag size={19} aria-hidden="true" />
        <strong>{activeClue.clueText ?? `Active clue · Head to ${activeClue.targetHubId}`}{activeClue.pin && ` PIN ${activeClue.pin}`}</strong>
      </div>}
      {isDuoApi && (squad.unbankedCash ?? 0) > 0 && !activeClue && <p className="notice">Waiting for a deposit hub to reopen.</p>}
      {(!isDuoApi || hubs.some(({ coordinates }) => coordinates)) && (
        <Suspense fallback={<p role="status">Loading campus map…</p>}>
          <CampusMap hubs={hubs} role={role} targetHubId={activeClue?.targetHubId} onSelectHub={onSelectHub} configuredOnly={isDuoApi} />
        </Suspense>
      )}
      <section className="card scan-card">
        {isDuoApi && activeClue && <div className="join-form">
          <label htmlFor="deposit-pin">Deposit PIN</label>
          <input id="deposit-pin" inputMode="numeric" autoComplete="off" maxLength={4} value={pin}
            onChange={(event) => setPinInput({ clue: clueKey, value: event.target.value.replace(/[^\d]/g, '') })} />
        </div>}
        {frozen && <p className="notice" role="status">Scanner frozen for {remainingTime(squad.freezeUntil, now)}</p>}
        {(squad.getawayUntil ?? 0) > now && <p className="notice" role="status">Getaway · {remainingTime(squad.getawayUntil, now)}</p>}
        <button className="button primary" disabled={!canScan} onClick={() => setScannerOpen(true)}><QrCode size={21} /> Scan hub QR</button>
        {import.meta.env.DEV && canPlay && <><p className="eyebrow">Simulate a scan</p>
        <div className="simulator">
          {hubIds.map((id) => <button key={id} className="button secondary" disabled={!canScan} onClick={() => void scan(id)}>{id}</button>)}
        </div></>}
        {message && <p className="notice" role="status">{message}</p>}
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
              {hub.gameTimers?.filter(({ endsAt }) => endsAt > now).map(({ kind, endsAt }) => (
                <p key={kind} className="muted">{kind === 'steal' ? 'Steal' : 'Deposit'} · {remainingTime(endsAt, now)}</p>
              ))}
              {(squad.hubCooldowns?.[hub.id] ?? 0) > now && <p className="muted">Squad cooldown · {remainingTime(squad.hubCooldowns?.[hub.id], now)}</p>}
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
