import { useEffect, useRef, useState, useCallback } from 'react'
import { Terminal as XTerm, type ITheme, type IDisposable } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { TerminalSquare, RotateCcw } from 'lucide-react'
import { useEditorStore } from '@/stores/editorStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { extensionTerminalEnv } from '@/extensions/host'
import { toTerminalTheme } from '@/extensions/theme'
import { useT } from '@/i18n/useT'
import { setActiveTerminalId } from '@/lib/terminalRef'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'

const DARK_TERM_THEME: ITheme = {
  background: '#1e1e1e', foreground: '#d4d4d4', cursor: '#aeafad',
  selectionBackground: '#264f78',
  black: '#1e1e1e',       red: '#f44747',    green: '#4ec9b0',  yellow: '#dcdcaa',
  blue: '#569cd6',        magenta: '#c586c0', cyan: '#9cdcfe',  white: '#d4d4d4',
  brightBlack: '#808080', brightRed: '#f44747', brightGreen: '#4ec9b0',
  brightYellow: '#dcdcaa', brightBlue: '#569cd6', brightMagenta: '#c586c0',
  brightCyan: '#9cdcfe',  brightWhite: '#ffffff'
}

const LIGHT_TERM_THEME: ITheme = {
  background: '#ffffff', foreground: '#1e1e1e', cursor: '#1e1e1e',
  selectionBackground: '#add6ff',
  black: '#1e1e1e',       red: '#cd3131',    green: '#00871f',  yellow: '#af8500',
  blue: '#0451a5',        magenta: '#a626a4', cyan: '#0598bc',  white: '#616161',
  brightBlack: '#808080', brightRed: '#cd3131', brightGreen: '#00871f',
  brightYellow: '#af8500', brightBlue: '#0451a5', brightMagenta: '#a626a4',
  brightCyan: '#0598bc',  brightWhite: '#1e1e1e'
}

export function currentTheme(): ITheme {
  const own = useSettingsStore.getState().theme === 'dark' ? DARK_TERM_THEME : LIGHT_TERM_THEME
  const { theme } = useExtensionsStore.getState()
  return theme ? toTerminalTheme(theme, own) : own
}

export default function Terminal() {
  const t = useT()
  const terminalPosition    = useEditorStore(s => s.terminalPosition)
  const setTerminalPosition = useEditorStore(s => s.setTerminalPosition)
  const workspacePath       = useSettingsStore(s => s.workspacePath)
  const theme               = useSettingsStore(s => s.theme)
  const extensionTheme      = useExtensionsStore(s => s.theme)

  const containerRef  = useRef<HTMLDivElement>(null)
  const termRef        = useRef<XTerm | null>(null)
  const fitAddonRef    = useRef<FitAddon | null>(null)
  const sessionIdRef   = useRef<string | null>(null)
  const spawnSeqRef    = useRef(0)
  const dataDisposeRef = useRef<IDisposable | null>(null)
  const resizeDisposeRef = useRef<IDisposable | null>(null)

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  const spawnSession = useCallback(async (resetDisplay: boolean) => {
    const term = termRef.current
    if (!term) return
    const spawn = ++spawnSeqRef.current

    if (sessionIdRef.current) {
      window.codegravity.terminalDispose(sessionIdRef.current)
      sessionIdRef.current = null
      setActiveTerminalId(null)
    }
    dataDisposeRef.current?.dispose()
    resizeDisposeRef.current?.dispose()

    if (resetDisplay) term.reset()

    let id: string
    try {
      const res = await window.codegravity.terminalCreate({
        cwd: useSettingsStore.getState().workspacePath || undefined,
        cols: term.cols,
        rows: term.rows,
        env: extensionTerminalEnv()
      })
      id = res.id
    } catch (err) {
      if (termRef.current === term) term.write(`\r\n\x1b[31m${err instanceof Error ? err.message : String(err)}\x1b[0m\r\n`)
      return
    }

    // Unmounted, or restarted again, while awaiting: nobody will use this shell, so don't leave it running.
    if (termRef.current !== term || spawnSeqRef.current !== spawn) { window.codegravity.terminalDispose(id); return }
    sessionIdRef.current = id
    setActiveTerminalId(id)
    dataDisposeRef.current = term.onData(data => window.codegravity.terminalWrite(id, data))
    resizeDisposeRef.current = term.onResize(({ cols, rows }) => window.codegravity.terminalResize(id, cols, rows))
    // The panel may have been resized while the shell was starting.
    window.codegravity.terminalResize(id, term.cols, term.rows)
  }, [])

  useEffect(() => {
    if (!containerRef.current) return

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Courier New", monospace',
      scrollback: 2000,
      theme: currentTheme()
    })

    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(containerRef.current)
    requestAnimationFrame(() => fitAddon.fit())
    termRef.current = term
    fitAddonRef.current = fitAddon

    // Ctrl+C copies when there's a selection (otherwise it interrupts, as always); Ctrl+V pastes:
    // returning false leaves the key to the browser, whose paste event xterm already handles.
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true
      const key = e.key.toLowerCase()
      if (key === 'v') return false
      if (key === 'c' && term.hasSelection()) {
        e.preventDefault()
        void navigator.clipboard.writeText(term.getSelection())
        term.clearSelection()
        return false
      }
      return true
    })

    void spawnSession(false)

    const offData = window.codegravity.onTerminalData(({ id, data }) => {
      if (id === sessionIdRef.current) term.write(data)
    })
    const offExit = window.codegravity.onTerminalExit(({ id, exitCode }) => {
      if (id !== sessionIdRef.current) return
      term.write(`\r\n\x1b[90m[${t('terminal.processExited')} ${exitCode}]\x1b[0m\r\n`)
      setActiveTerminalId(null)
    })

    const ro = new ResizeObserver(() => {
      try {
        fitAddon.fit()
      } catch { /* container not ready */ }
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      offData()
      offExit()
      dataDisposeRef.current?.dispose()
      resizeDisposeRef.current?.dispose()
      if (sessionIdRef.current) window.codegravity.terminalDispose(sessionIdRef.current)
      term.dispose()
      termRef.current = null
      fitAddonRef.current = null
      sessionIdRef.current = null
      setActiveTerminalId(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacePath])

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = currentTheme()
  }, [theme, extensionTheme])

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY })
  }, [])

  const handleRestart = useCallback(() => {
    spawnSession(true)
  }, [spawnSession])

  const menuItems: ContextMenuEntry[] = [
    { label: t('terminal.moveToBottom'), checked: terminalPosition === 'bottom', onClick: () => setTerminalPosition('bottom') },
    { label: t('terminal.moveToLeft'),   checked: terminalPosition === 'left',   onClick: () => setTerminalPosition('left')   },
    { label: t('terminal.moveToRight'),  checked: terminalPosition === 'right',  onClick: () => setTerminalPosition('right')  }
  ]

  return (
    <div className="flex flex-col h-full bg-bg-primary" onContextMenu={handleContextMenu}>
      <div className="flex items-center justify-between h-8 px-3 bg-bg-secondary border-b border-border-color shrink-0">
        <div className="flex items-center gap-2">
          <TerminalSquare size={13} strokeWidth={1.5} className="text-fg-secondary" />
          <span className="text-xs text-fg-secondary uppercase tracking-wider">{t('terminal.title')}</span>
        </div>
        <button
          onClick={handleRestart}
          title={t('terminal.clear')}
          className="text-fg-muted hover:text-fg-primary transition-colors"
        >
          <RotateCcw size={12} />
        </button>
      </div>
      <div ref={containerRef} className="flex-1 overflow-hidden" style={{ padding: '4px 2px' }} />
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}
    </div>
  )
}
