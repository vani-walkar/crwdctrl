import { lazy, Suspense, useCallback, useState } from 'react'
import { Flag, QrCode, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import CampusMap from '../components/CampusMap'
import { HubBadges, useClock } from '../components/HubBadges'
import ReportIssueModal from '../components/ReportIssueModal'
import { useGame } from '../context/GameContext'
import { hubIds, money, remainingTime, type HubId } from '../lib/gameRules'
import { issueReportLabels } from '../lib/issueReports'

const QrScannerModal = lazy(() => import('../components/QrScannerModal'))

export default function PlayPage() {
  const { room, ready, hubs, message, scanHub, reportIssue, issueReports, isDuoApi } = useGame()
  const [scannerOpen, setScannerOpen] = useState(false)
  const [reportId, setReportId] = useState<HubId>()
  const [selected, setSelected] = useState<HubId>()
  const now = useClock()
  const reportHub = hubs.find((hub) => hub.id === reportId)
  const onSelectHub = useCallback((id: HubId) => {
    setSelected(id)
    document.getElementById(`hub-${id}`)?.scrollIntoView({ block: 'nearest' })
  }, [])

  if (isDuoApi && room?.squad) {
    return <div className="page"><section className="card"><p>Match play is unavailable in the Duo API.</p><Link to="/role">View your duo</Link></section></div>
  }
  if (!room?.role || !room.squad) {
    return <div className="page"><section className="card"><p>Join a squad to play.</p><Link to={room ? '/role' : '/'}>Go to lobby</Link></section></div>
  }
  const { activeClue, half, role, squad } = room
  const canPlay = ready && room.status === 'started'

  return (
    <div className="page">
      <div className="page-title"><h1>Play</h1><p>{room.status === 'finished' ? 'Match complete' : `Half ${half} of 2 · ${remainingTime(room.deadline, now)} left`} · {squad.name}</p></div>
      <section className="card play-summary">
        <div><p className="eyebrow">Squad cash</p><strong className="cash">{money.format(squad.totalCash)}</strong></div>
        <span className="pill squad">{role}</span>
      </section>
      {activeClue && <div className="clue"><Flag size={19} aria-hidden="true" /><strong>Active clue · Head to {activeClue.targetHubId}</strong></div>}
      <CampusMap hubs={hubs} role={role} targetHubId={activeClue?.targetHubId} onSelectHub={onSelectHub} />
      <section className="card scan-card">
        <button className="button primary" disabled={!canPlay} onClick={() => setScannerOpen(true)}><QrCode size={21} /> Scan hub QR</button>
        {import.meta.env.DEV && canPlay && <><p className="eyebrow">Simulate a scan</p>
        <div className="simulator">
          {hubIds.map((id) => <button key={id} className="button secondary" onClick={() => scanHub(id)}>{id}</button>)}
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
              {latestReport && <p className="muted" role="status">Latest report · {issueReportLabels[latestReport.status]}</p>}
              <button className="text-button" disabled={!canPlay} onClick={() => setReportId(hub.id)}>
                <TriangleAlert size={16} aria-hidden="true" /> Report Hub Issue
              </button>
            </article>
          )
        })}
      </section>
      {scannerOpen && canPlay && (
        <Suspense fallback={<p className="notice" role="status">Loading QR scanner…</p>}>
          <QrScannerModal onClose={() => setScannerOpen(false)} onScan={(id) => {
            scanHub(id)
            setScannerOpen(false)
          }} />
        </Suspense>
      )}
      {reportHub && <ReportIssueModal hub={reportHub} onClose={() => setReportId(undefined)}
        onSubmit={(photo) => reportIssue(reportHub.id, photo)} />}
    </div>
  )
}
