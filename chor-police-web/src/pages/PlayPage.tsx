import { useCallback, useState } from 'react'
import { Flag, QrCode, TriangleAlert } from 'lucide-react'
import CampusMap from '../components/CampusMap'
import { HubBadges, useClock } from '../components/HubBadges'
import QrScannerModal from '../components/QrScannerModal'
import ReportIssueModal from '../components/ReportIssueModal'
import { useGame } from '../context/GameContext'
import { hubIds, money, type HubId } from '../lib/gameRules'
import { issueReportLabels } from '../lib/issueReports'

export default function PlayPage() {
  const { activeClue, half, hubs, message, role, squad, scanHub, reportIssue, issueReports } = useGame()
  const [scannerOpen, setScannerOpen] = useState(false)
  const [reportId, setReportId] = useState<HubId>()
  const [selected, setSelected] = useState<HubId>()
  const now = useClock()
  const reportHub = hubs.find((hub) => hub.id === reportId)
  const onSelectHub = useCallback((id: HubId) => {
    setSelected(id)
    document.getElementById(`hub-${id}`)?.scrollIntoView({ block: 'nearest' })
  }, [])

  return (
    <div className="page">
      <div className="page-title"><h1>Play</h1><p>Half {half} of 2 · {squad.name}</p></div>
      <section className="card play-summary">
        <div><p className="eyebrow">Squad cash</p><strong className="cash">{money.format(squad.totalCash)}</strong></div>
        <span className="pill squad">{role}</span>
      </section>
      {activeClue && <div className="clue"><Flag size={19} aria-hidden="true" /><strong>Active clue · Head to {activeClue.targetHubId}</strong></div>}
      <CampusMap hubs={hubs} role={role} targetHubId={activeClue?.targetHubId} onSelectHub={onSelectHub} />
      <section className="card scan-card">
        <button className="button primary" onClick={() => setScannerOpen(true)}><QrCode size={21} /> Scan hub QR</button>
        <p className="eyebrow">Simulate a scan</p>
        <div className="simulator">
          {hubIds.map((id) => <button key={id} className="button secondary" onClick={() => scanHub(id)}>{id}</button>)}
        </div>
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
              <button className="text-button" onClick={() => setReportId(hub.id)}>
                <TriangleAlert size={16} aria-hidden="true" /> Report Hub Issue
              </button>
            </article>
          )
        })}
      </section>
      {scannerOpen && <QrScannerModal onClose={() => setScannerOpen(false)} onScan={(id) => {
        scanHub(id)
        setScannerOpen(false)
      }} />}
      {reportHub && <ReportIssueModal hub={reportHub} onClose={() => setReportId(undefined)}
        onSubmit={(photo) => reportIssue(reportHub.id, photo)} />}
    </div>
  )
}
