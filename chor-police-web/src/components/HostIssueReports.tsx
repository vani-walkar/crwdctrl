import { useState } from 'react'
import { useGame } from '../context/GameContext'
import { issueReportLabels, type IssueReport, type ReviewDecision } from '../lib/issueReports'
import ReportPhoto from './ReportPhoto'

function IssueReview({ report, hubName }: { report: IssueReport; hubName: string }) {
  const { reviewIssue } = useGame()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)

  async function decide(decision: ReviewDecision) {
    setSaving(true)
    setError(false)
    try {
      await reviewIssue(report.id, decision)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="host-report">
      <div className="section-heading">
        <h3>{report.hubId} · {hubName}</h3>
        <span className={`pill ${report.status === 'pending' ? 'cooldown' : report.status === 'confirmed' ? 'active' : 'neutral'}`}>
          {issueReportLabels[report.status]}
        </span>
      </div>
      <ReportPhoto photo={report.photo} alt={`Tamper evidence for ${hubName}`} />
      {report.status === 'pending' && (
        <div className="report-actions">
          <button className="button primary" type="button" disabled={saving}
            onClick={() => void decide('confirmed')}>Confirm tampering</button>
          <button className="button secondary" type="button" disabled={saving}
            onClick={() => void decide('dismissed')}>Dismiss report</button>
        </div>
      )}
      {error && <p className="notice" role="alert">Could not save the decision. Please try again.</p>}
    </li>
  )
}

export default function HostIssueReports() {
  const { hubs, issueReports, issueReportsError } = useGame()

  return (
    <section className="card report-body">
      <h2>Tamper reports</h2>
      {issueReportsError && <p className="notice" role="alert">Could not load tamper reports.</p>}
      {!issueReports.length && !issueReportsError && <p className="muted">No reports yet.</p>}
      {issueReports.length > 0 && (
        <ul className="host-reports">
          {issueReports.map((report) => (
            <IssueReview key={report.id} report={report}
              hubName={hubs.find((hub) => hub.id === report.hubId)?.name ?? 'Campus hub'} />
          ))}
        </ul>
      )}
    </section>
  )
}
