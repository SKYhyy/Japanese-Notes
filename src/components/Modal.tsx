import { useEffect, useId, useRef, type ReactNode } from 'react'
import { CloseIcon } from './Icons'

type ModalProps = {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
  headerExtra?: ReactNode
}

export function Modal({
  open,
  title,
  onClose,
  children,
  className = '',
  headerExtra,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const handleCancel = (event: Event) => {
      event.preventDefault()
      onClose()
    }
    dialog.addEventListener('cancel', handleCancel)
    return () => dialog.removeEventListener('cancel', handleCancel)
  }, [onClose])

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`.trim()}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onClose={() => {
        if (open) onClose()
      }}
    >
      <div className="modal-surface">
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <div className="modal-header-actions">
            {headerExtra}
            <button className="icon-button" type="button" onClick={onClose} aria-label="关闭">
              <CloseIcon />
            </button>
          </div>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </dialog>
  )
}
