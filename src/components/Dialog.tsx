import { useEffect } from 'react'

export interface DialogButton {
  label: string
  onClick: () => void
  variant?: 'primary' | 'danger' | 'default'
}

interface DialogProps {
  title: string
  message?: string
  buttons: DialogButton[]
  onClose: () => void
}

const VARIANT_CLASSES: Record<NonNullable<DialogButton['variant']>, string> = {
  primary: 'bg-accent-blue text-white hover:bg-accent-blue-hover',
  danger:  'bg-error text-white hover:opacity-90',
  default: 'bg-input-bg border border-border-color text-fg-primary hover:bg-bg-tertiary'
}

export default function Dialog({ title, message, buttons, onClose }: DialogProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-[380px] bg-bg-secondary border border-border-color rounded-lg shadow-2xl p-5"
      >
        <p className="text-sm font-medium text-fg-primary mb-1.5">{title}</p>
        {message && <p className="text-xs text-fg-secondary mb-4 leading-relaxed whitespace-pre-line select-text">{message}</p>}
        <div className="flex justify-end gap-2 mt-4">
          {buttons.map((b, i) => (
            <button
              key={i}
              onClick={b.onClick}
              className={`px-3.5 py-1.5 rounded text-xs font-medium transition-colors ${VARIANT_CLASSES[b.variant ?? 'default']}`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
