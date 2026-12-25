import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'

export interface ContextMenuItem {
  label: string
  onClick: () => void
  checked?: boolean
  separator?: false
}

export interface ContextMenuSeparator {
  separator: true
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator

interface ContextMenuProps {
  x: number
  y: number
  items: ContextMenuEntry[]
  onClose: () => void
}

export default function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleDown)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleDown)
      document.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  // Clamp to the viewport using the menu's real size; one taller than the window scrolls.
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - box.height - 8))
    })
  }, [x, y, items.length])
  const style: React.CSSProperties = { position: 'fixed', ...pos, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', zIndex: 9999 }

  return (
    <div
      ref={ref}
      style={style}
      className="bg-bg-secondary border border-border-color rounded shadow-xl py-1 min-w-[180px] select-none"
    >
      {items.map((entry, i) => {
        if ('separator' in entry && entry.separator) {
          return <div key={i} className="my-1 border-t border-border-color" />
        }
        const item = entry as ContextMenuItem
        return (
          <button
            key={i}
            onClick={() => { item.onClick(); onClose() }}
            className="w-full text-left px-3 py-1.5 text-xs text-fg-primary hover:bg-bg-selection flex items-center gap-2 transition-colors"
          >
            <span className="w-3 flex items-center justify-center shrink-0">
              {item.checked && <Check size={11} className="text-accent-blue" />}
            </span>
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
