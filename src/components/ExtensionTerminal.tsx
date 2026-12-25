import { useEffect, useRef } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { ExtensionTerminal as Session } from '@/extensions/host'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { currentTheme } from './Terminal'

/** A terminal that an extension opened. It keeps running, and what it has printed, while another tab is in front. */
export default function ExtensionTerminal({ session }: { session: Session }) {
  const ref = useRef<HTMLDivElement>(null)
  const theme = useSettingsStore(s => s.theme)
  const extensionTheme = useExtensionsStore(s => s.theme)

  useEffect(() => {
    const { term } = session, fit = new FitAddon()
    term.loadAddon(fit)
    if (term.element) ref.current!.appendChild(term.element)
    else term.open(ref.current!)
    const observer = new ResizeObserver(() => { try { fit.fit() } catch { /* not laid out yet */ } })
    observer.observe(ref.current!)
    return () => { observer.disconnect(); fit.dispose() }
  }, [session])
  useEffect(() => { session.term.options.theme = currentTheme() }, [session, theme, extensionTheme])

  return <div ref={ref} className="flex-1 min-h-0 overflow-hidden bg-bg-primary" style={{ padding: '4px 2px' }} />
}
