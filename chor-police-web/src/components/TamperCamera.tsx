import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'

export default function TamperCamera({ onCapture }: { onCapture: (photo: Blob) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = video.current
    if (!element) return
    let active = true
    let stream: MediaStream | undefined

    async function startCamera(player: HTMLVideoElement) {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera access requires HTTPS or localhost.')
        return
      }
      try {
        const camera = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } },
        })
        if (!active) {
          camera.getTracks().forEach((track) => track.stop())
          return
        }
        stream = camera
        player.srcObject = camera
        await player.play()
      } catch (cause) {
        if (!active) return
        stream?.getTracks().forEach((track) => track.stop())
        player.srcObject = null
        setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? 'Camera access was denied. Allow it in your browser and try again.'
          : 'Could not open the camera. Check that a camera is available and try again.')
      }
    }

    void startCamera(element)
    return () => {
      active = false
      stream?.getTracks().forEach((track) => track.stop())
      element.srcObject = null
    }
  }, [attempt])

  function takePhoto() {
    const player = video.current
    if (!player?.videoWidth || !player.videoHeight || capturing) return
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) {
      setError('Could not capture the photo. Try again.')
      return
    }
    const scale = Math.min(1, 1280 / Math.max(player.videoWidth, player.videoHeight))
    canvas.width = Math.round(player.videoWidth * scale)
    canvas.height = Math.round(player.videoHeight * scale)
    setCapturing(true)
    context.drawImage(player, 0, 0, canvas.width, canvas.height)
    canvas.toBlob((photo) => {
      setCapturing(false)
      if (photo) onCapture(photo)
      else setError('Could not capture the photo. Try again.')
    }, 'image/jpeg', 0.82)
  }

  return (
    <>
      <video ref={video} className="tamper-video" aria-label="Live camera preview" autoPlay playsInline muted
        onPlaying={() => setReady(true)} />
      {error ? (
        <>
          <p className="notice" role="alert">{error}</p>
          <button className="button secondary" type="button" onClick={() => {
            setError('')
            setReady(false)
            setAttempt((value) => value + 1)
          }}>Retry camera</button>
        </>
      ) : (
        <>
          {!ready && <p className="muted" role="status">Opening camera…</p>}
          <button className="button primary" type="button" onClick={takePhoto} disabled={!ready || capturing}>
            <Camera size={19} aria-hidden="true" /> Take photo
          </button>
        </>
      )}
    </>
  )
}
