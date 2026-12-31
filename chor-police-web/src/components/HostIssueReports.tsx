import { useEffect, useState } from 'react'
import { useGame } from '../context/GameContext'
import { issueReportLabels, type IssueReport, type ReviewDecision } from '../lib/issueReports'
import ReportPhoto from './ReportPhoto'
import { fetchDuoPhoto } from '../lib/duoApi'
import { CountdownList } from './MatchTimers'

function IssueReview({ report, hubName, now, reviewClosed }: { report: IssueReport; hubName: string; now: number; reviewClosed: boolean }) {
  const { reviewIssue } = useGame()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState<Blob>()
  const [photoError, setPhotoError] = useState(false)
  const photoUrl = report.photoUrl

  useEffect(() => {
    if (!photoUrl) return
    const controller = new AbortController()
    fetchDuoPhoto(photoUrl, controller.signal).then((blob) => {
      if (!controller.signal.aborted) setPhoto(blob)
    }).catch(() => {
      if (!controller.signal.aborted) setPhotoError(true)
    })
    return () => controller.abort()
  }, [photoUrl])
  const evidence = report.photo ?? photo

  async function decide(decision: ReviewDecision) {
    setSaving(true)
    setError('')
    try {
      await reviewIssue(report.id, decision)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the decision. Please try again.')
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
      {report.reporter && <p className="muted">Reported by {report.reporter}{report.suspect && ` · Flagged squad ${report.suspect}`}</p>}
      <CountdownList now={now} entries={[{ label: 'Report verification window', endsAt: report.verificationEndsAt }]} />
      {evidence && <ReportPhoto photo={evidence} alt={`Tamper evidence for ${hubName}`} />}
      {photoUrl && !evidence && <p role="status">{photoError ? 'Could not load the report photo.' : 'Loading report photo…'}</p>}
      {report.status === 'pending' && (reviewClosed ? <p className="muted">Review closed at full time.</p> : (
        <div className="report-actions">
          <button className="button primary" type="button" disabled={saving}
            onClick={() => void decide('confirmed')}>Confirm tampering</button>
          <button className="button secondary" type="button" disabled={saving}
            onClick={() => void decide('dismissed')}>Dismiss report</button>
        </div>
      ))}
      {error && <p className="notice" role="alert">{error}</p>}
    </li>
  )
}

export default function HostIssueReports({ now }: { now: number }) {
  const { hubs, issueReports, isDuoApi, room } = useGame()
  const reviewClosed = isDuoApi && room?.status === 'finished'

  return (
    <section className="card report-body">
      <h2>Tamper reports</h2>
      {!issueReports.length && <p className="muted">No reports yet.</p>}
      {issueReports.length > 0 && (
        <ul className="host-reports">
          {issueReports.map((report) => (
            <IssueReview key={report.id} report={report} now={now} reviewClosed={reviewClosed}
              hubName={hubs.find((hub) => hub.id === report.hubId)?.name ?? 'Campus hub'} />
          ))}
        </ul>
      )}
    </section>
  )
}
