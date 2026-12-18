import { useEffect, useId, useRef, useState } from 'react'
import { parseHubCode, type HubId } from '../lib/gameRules'
import Modal from './Modal'

export default function QrScannerModal({ onScan, onClose }: {
  onScan: (hubId: HubId) => void
  onClose: () => void
}) {
  const readerId = useId()
  const [status, setStatus] = useState('Starting camera…')
  const scanCallback = useRef(onScan)
  useEffect(() => { scanCallback.current = onScan }, [onScan])

  useEffect(() => {
    let closed = false
    let accepted = false
    const start = async () => {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
      if (closed) return
      const reader = new Html5Qrcode(readerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        verbose: false,
      })
      try {
        await reader.start(
          { facingMode: 'environment' },
          { fps: 8 },
          (value) => {
            if (closed || accepted) return
            const hubId = parseHubCode(value)
            if (!hubId) {
              setStatus('This code is not a Chor-Police hub. Try an H1–H6 code.')
              return
            }
            accepted = true
            scanCallback.current(hubId)
          },
          () => {},
        )
        if (!closed && !accepted) setStatus('Point the camera at the hub QR code.')
        return async () => {
          await reader.stop()
          reader.clear()
        }
      } catch {
        if (!closed) setStatus('Camera unavailable. Check permissions or use a simulator button.')
      }
    }
    const reader = start().catch(() => {
      if (!closed) setStatus('Scanner unavailable. Use a simulator button.')
    })
    return () => {
      closed = true
      void reader.then((stop) => stop?.()).catch(() => {
        // The reader can be detached while a camera request is still pending.
      })
    }
  }, [readerId])

  return (
    <Modal title="Scan hub QR" onClose={onClose}>
      <p className="muted" role="status">{status}</p>
      <div className="qr-reader" id={readerId} />
    </Modal>
  )
}
