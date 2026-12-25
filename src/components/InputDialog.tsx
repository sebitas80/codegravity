import { useEffect, useRef, useState } from 'react'

interface InputDialogProps {
  title: string
  placeholder?: string
  initialValue?: string
  confirmLabel: string
  cancelLabel: string
  onSubmit: (value: string) => void
  onClose: () => void
}

export default function InputDialog({
  title, placeholder, initialValue = '', confirmLabel, cancelLabel, onSubmit, onClose
}: InputDialogProps) {
  const [value, setValue] = useState(initialValue)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  function submit() {
    const v = value.trim()
    if (v) onSubmit(v)
  }

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-[400px] bg-bg-secondary border border-border-color rounded-lg shadow-2xl p-5"
      >
        <p className="text-sm font-medium text-fg-primary mb-3">{title}</p>
        <input
          ref={inputRef}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onClose()
          }}
          placeholder={placeholder}
          className="w-full bg-input-bg border border-border-color rounded px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none"
        />
        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 rounded text-xs font-medium bg-input-bg border border-border-color text-fg-primary hover:bg-bg-tertiary transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            onClick={submit}
            disabled={!value.trim()}
            className="px-3.5 py-1.5 rounded text-xs font-medium bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-40 transition-colors"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
