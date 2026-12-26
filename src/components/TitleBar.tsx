import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { useT } from '@/i18n/useT'
import { isMac, isWindows } from '@/lib/system'

/** On Windows, CSS makes the bar move the window. The other systems' web views can't: this does it. */
function onMouseDown(e: MouseEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('.no-drag')) return
  e.preventDefault()
  if (e.detail === 2) window.codegravity.maximizeWindow()
  else window.codegravity.dragWindow()
}

/** The bar at the top: what it's given, and the window's buttons. On a Mac those are the system's own, on the left. */
export default function TitleBar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      onMouseDown={isWindows ? undefined : onMouseDown}
      className={`drag-region flex items-center h-8 bg-bg-secondary border-b border-border-color shrink-0 text-xs text-fg-secondary ${isMac ? 'pl-[72px]' : ''} ${className}`}
    >
      {children}
      {!isMac && <WindowButtons />}
    </div>
  )
}

function WindowButtons() {
  const t = useT()
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    const update = () => void window.codegravity.isWindowMaximized().then(setMaximized)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const button = (name: 'minimize' | 'maximize' | 'restore' | 'close', onClick: () => void, drawing: ReactNode, hover = 'hover:bg-bg-hover hover:text-fg-primary') => (
    <button data-window={name} title={t(`window.${name}`)} aria-label={t(`window.${name}`)} tabIndex={-1} onClick={onClick} className={`w-[46px] h-full flex items-center justify-center transition-colors ${hover}`}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" shapeRendering="crispEdges">{drawing}</svg>
    </button>
  )
  return (
    <div className="no-drag flex h-full shrink-0 ml-auto">
      {button('minimize', () => window.codegravity.minimizeWindow(), <path d="M0 5.5h10" />)}
      {maximized
        ? button('restore', () => window.codegravity.maximizeWindow(), <path d="M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" />)
        : button('maximize', () => window.codegravity.maximizeWindow(), <path d="M.5.5h9v9h-9z" />)}
      {button('close', () => window.codegravity.closeWindow(), <path d="M0 0l10 10M10 0L0 10" shapeRendering="auto" />, 'hover:bg-[#e81123] hover:text-white')}
    </div>
  )
}
