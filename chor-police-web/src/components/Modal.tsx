import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export default function Modal({ title, onClose, children }: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return (
    <dialog ref={dialog} className="modal" aria-labelledby={heading} onCancel={(event) => {
      event.preventDefault()
      onClose()
    }}>
      <div className="section-heading">
        <h2 id={heading}>{title}</h2>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close dialog"><X size={19} /></button>
      </div>
      {children}
    </dialog>
  )
}
