import { useState } from 'react'
import type { Hub } from '../lib/gameRules'
import Modal from './Modal'
import ReportPhoto from './ReportPhoto'
import TamperCamera from './TamperCamera'

export default function ReportIssueModal({ hub, onSubmit, onClose }: {
  hub: Hub
  onSubmit: (photo: Blob) => Promise<void>
  onClose: () => void
}) {
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  return (
    <Modal title="Report hub issue" onClose={() => { if (!sending) onClose() }}>
      <p className="muted">{hub.id} · {hub.name}</p>
      <div className="report-body">
        {photo ? (
          <>
            <ReportPhoto photo={photo} alt={`Captured photo of ${hub.name}`} />
            <p className="muted">Host review is available in this browser.</p>
            {error && <p className="notice" role="alert">{error}</p>}
            <div className="report-actions">
              <button className="button secondary" type="button" disabled={sending} onClick={() => {
                setError('')
                setPhoto(null)
              }}>Retake photo</button>
              <button className="button primary" type="button" disabled={sending} onClick={async () => {
                setSending(true)
                setError('')
                try {
                  await onSubmit(photo)
                  onClose()
                } catch {
                  setError('Could not submit the photo. Please try again.')
                  setSending(false)
                }
              }}>{sending ? 'Sending…' : 'Send to host'}</button>
            </div>
          </>
        ) : <TamperCamera onCapture={setPhoto} />}
      </div>
    </Modal>
  )
}
