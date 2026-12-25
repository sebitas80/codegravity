import { useEffect, useRef, useState } from 'react'
import { ArrowDownToDot, ArrowUpFromDot, ChevronDown, ChevronRight, Pause, Pencil, Play, Plus, Redo2, Settings, Square, X } from 'lucide-react'
import { useT } from '@/i18n/useT'
import * as debug from '@/extensions/debug'
import { useSettingsStore } from '@/stores/settingsStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { useEditorStore } from '@/stores/editorStore'
import { basename } from '@/utils/path'

const { useDebugStore } = debug
const BUTTON = 'p-1 rounded text-fg-secondary hover:text-fg-primary hover:bg-bg-tertiary disabled:opacity-40'

function Section({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="border-b border-border-color">
      <div className="flex items-center gap-1 px-2 py-1">
        <button onClick={() => setOpen(!open)} className="flex flex-1 items-center gap-1 text-[10px] uppercase tracking-wider text-fg-secondary">{open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}{title}</button>
        {extra}
      </div>
      {open && <div className="pb-1.5">{children}</div>}
    </div>
  )
}

function Value({ session, variable, depth }: { session: debug.Session; variable: debug.Variable; depth: number }) {
  const [children, setChildren] = useState<debug.Variable[] | null>(null)
  const inside = variable.variablesReference > 0
  return (
    <>
      <button
        onClick={() => { if (!inside) return; if (children) setChildren(null); else void debug.variablesOf(session, variable.variablesReference).then(setChildren) }}
        title={`${variable.type ? `${variable.type}\n` : ''}${variable.value}`} className="flex items-center gap-1 w-full py-px pr-2 text-left font-mono text-[11px] hover:bg-bg-tertiary" style={{ paddingLeft: 10 + depth * 12 }}
      >
        <span className="w-3 shrink-0">{inside && (children ? <ChevronDown size={11} /> : <ChevronRight size={11} />)}</span>
        <span className="truncate"><span className="text-accent-blue">{variable.name}</span>{variable.name && ': '}<span className={variable.type === 'error' ? 'text-error' : 'text-fg-primary'}>{variable.value}</span></span>
      </button>
      {children?.map((c, i) => <Value key={`${i}:${c.name}`} session={session} variable={c} depth={depth + 1} />)}
    </>
  )
}
function Scope({ session, scope }: { session: debug.Session; scope: debug.Session['scopes'][number] }) {
  const [list, setList] = useState<debug.Variable[] | null>(null)
  const open = () => debug.variablesOf(session, scope.variablesReference).then(setList)
  useEffect(() => { if (!scope.expensive) void open() }, [])
  return (
    <>
      <button onClick={() => list ? setList(null) : void open()} className="flex items-center gap-1 w-full px-2 py-0.5 text-[11px] text-left text-fg-secondary hover:bg-bg-tertiary">{list ? <ChevronDown size={11} /> : <ChevronRight size={11} />}{scope.name}</button>
      {list?.map((v, i) => <Value key={`${i}:${v.name}`} session={session} variable={v} depth={1} />)}
    </>
  )
}
function Watch({ session, expression, onRemove }: { session?: debug.Session; expression: string; onRemove: () => void }) {
  const [value, setValue] = useState<debug.Variable | null>(null)
  useEffect(() => { setValue(null); if (session?.stopped != null) void debug.evaluate(expression, 'watch').then(setValue) }, [expression, session?.id, session?.round, session?.frame, session?.stopped])
  return (
    <div className="flex items-start group">
      <div className="flex-1 min-w-0">{session && value ? <Value key={session.round} session={session} variable={value} depth={0} /> : <p className="pl-[26px] py-px truncate font-mono text-[11px] text-fg-muted">{expression}</p>}</div>
      <button onClick={onRemove} className="p-0.5 mr-1 opacity-0 group-hover:opacity-100 text-fg-muted hover:text-fg-primary"><X size={11} /></button>
    </div>
  )
}

/** Debugging: what to start, what the program was doing when it stopped, and where to stop it. */
export default function DebugPanel() {
  const t = useT()
  const { sessions, active, breakpoints, watches, configurations, chosen } = useDebugStore()
  const workspacePath = useSettingsStore(s => s.workspacePath)
  const session = sessions.find(s => s.id === active), paused = session?.stopped != null
  useEffect(() => { void debug.launchFile() }, [workspacePath])
  const can = (command: Parameters<typeof debug.step>[0], Icon: React.ElementType, title: string, enabled: boolean) => <button onClick={() => debug.step(command)} disabled={!enabled} title={title} className={BUTTON}><Icon size={14} /></button>

  return (
    <div className="flex flex-col h-full" data-panel="debug">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border-color">
        <button onClick={() => void debug.startDebugging()} title={`${t(session ? 'debug.continue' : 'menu.startDebugging')} (F5)`} disabled={!!session && !paused} className="p-1 rounded text-success hover:bg-bg-tertiary disabled:opacity-40"><Play size={14} /></button>
        {session ? <>
          {can('pause', Pause, t('debug.pause'), !paused)}
          {can('next', Redo2, `${t('debug.stepOver')} (F10)`, paused)}
          {can('stepIn', ArrowDownToDot, `${t('debug.stepInto')} (F11)`, paused)}
          {can('stepOut', ArrowUpFromDot, `${t('debug.stepOut')} (Shift+F11)`, paused)}
          <button onClick={debug.stopDebugging} title={`${t('debug.stop')} (Shift+F5)`} className="p-1 rounded text-error hover:bg-bg-tertiary"><Square size={14} /></button>
          <span className="flex-1 min-w-0 truncate text-right text-[11px] text-fg-muted">{session.name}</span>
        </> : <>
          <select value={chosen} onChange={e => useDebugStore.setState({ chosen: e.target.value })} title={t('debug.title')} className="flex-1 min-w-0 px-1.5 py-1 rounded bg-input-bg border border-border-color text-[11px] text-fg-primary">
            {!configurations.length && <option value="">{t('debug.title')}</option>}
            {configurations.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
          <button onClick={() => void debug.openLaunchFile()} disabled={!workspacePath} title="launch.json" className={BUTTON}><Settings size={14} /></button>
        </>}
      </div>
      <div className="flex-1 overflow-y-auto">
        <Section title={t('debug.variables')}>{session?.scopes.map((s, i) => <Scope key={`${session.round}:${session.frame}:${i}`} session={session} scope={s} />)}</Section>
        <Section title={t('debug.watch')}>
          {watches.map((w, i) => <Watch key={`${i}:${w}`} session={session} expression={w} onRemove={() => useDebugStore.setState({ watches: watches.filter((_, j) => j !== i) })} />)}
          <form onSubmit={e => { e.preventDefault(); const box = e.currentTarget.elements[0] as HTMLInputElement, text = box.value.trim(); if (text) useDebugStore.setState({ watches: [...watches, text] }); box.value = '' }} className="flex items-center px-2 text-fg-muted">
            <Plus size={11} /><input aria-label={t('debug.watch')} className="flex-1 min-w-0 px-1 font-mono text-[11px] text-fg-primary" />
          </form>
        </Section>
        <Section title={t('debug.callStack')}>
          {sessions.map(s => <div key={s.id}>
            {(sessions.length > 1 || s.threads.length > 1) && <p className="px-2 pt-0.5 truncate text-[11px] text-fg-secondary">{s.name}{s.reason && s.stopped !== null && ` · ${s.reason}`}</p>}
            {s.threads.length > 1 && s.stopped !== null && s.threads.map(th => <button key={th.id} onClick={() => void debug.pickThread(s.id, th.id)} className={`block w-full px-3 truncate text-left text-[11px] hover:bg-bg-tertiary ${th.id === s.stopped ? 'text-fg-primary' : 'text-fg-muted'}`}>{th.name}</button>)}
            {s.frames.map((f, i) => (
              <button key={f.id} onClick={() => void debug.pickFrame(s.id, i)} className={`flex gap-2 w-full px-4 py-px text-left text-[11px] hover:bg-bg-tertiary ${s.id === active && i === s.frame ? 'bg-bg-selection text-fg-primary' : 'text-fg-primary'}`}>
                <span className="flex-1 truncate">{f.name}</span><span className="text-fg-muted">{f.source?.name ?? (f.source?.path && basename(f.source.path))}:{f.line}</span>
              </button>
            ))}
          </div>)}
        </Section>
        <Section title={t('debug.breakpoints')}>
          {breakpoints.map(b => (
            <div key={`${b.path}:${b.line}`} className="flex items-center gap-1.5 px-2 py-px group text-[11px]">
              <input type="checkbox" checked={b.enabled} onChange={e => debug.changeBreakpoint(b, { enabled: e.target.checked })} aria-label={basename(b.path)} />
              <button onClick={() => void openFileInEditor(b.path, basename(b.path)).then(() => useEditorStore.getState().setPendingReveal({ path: b.path, line: b.line + 1, column: 0, length: 0 }))} title={b.path} className="flex-1 min-w-0 truncate text-left text-fg-primary">{basename(b.path)}:{b.line + 1} <span className="font-mono text-fg-muted">{b.condition}</span></button>
              <button onClick={() => void debug.editCondition(b)} title={t('debug.condition')} className="opacity-0 group-hover:opacity-100 text-fg-muted hover:text-fg-primary"><Pencil size={11} /></button>
              <button onClick={() => debug.changeBreakpoint(b, null)} title={t('editor.close')} className="opacity-0 group-hover:opacity-100 text-fg-muted hover:text-fg-primary"><X size={11} /></button>
            </div>
          ))}
        </Section>
        {!debug.canDebug() && <p className="p-3 text-[11px] leading-relaxed text-fg-muted">{t('debug.none')}</p>}
      </div>
    </div>
  )
}

/** What the program prints and, below, a place to try expressions. */
export function DebugConsole() {
  const t = useT()
  const output = useDebugStore(s => s.output)
  const [text, setText] = useState('')
  const [back, setBack] = useState<{ list: string[]; at: number }>({ list: [], at: 0 })
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView() }, [output])
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && text.trim()) { void debug.runInConsole(text); setBack({ list: [...back.list, text], at: back.list.length + 1 }); setText('') }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const at = Math.max(0, Math.min(back.list.length, back.at + (e.key === 'ArrowUp' ? -1 : 1))); setBack({ ...back, at }); setText(back.list[at] ?? ''); e.preventDefault() }
  }
  return (
    <div className="flex flex-col h-full bg-bg-primary" data-panel="debug-console">
      <div className="flex-1 overflow-y-auto px-3 py-1 font-mono text-xs whitespace-pre-wrap break-words select-text">
        {output.map(o => <span key={o.id} className={o.kind === 'stderr' || o.kind === 'important' ? 'text-error' : o.kind === 'input' ? 'text-accent-blue' : o.kind === 'console' ? 'text-fg-secondary' : 'text-fg-primary'}>{o.text.replace(/\x1b\[[\d;]*m/g, '')}</span>)}
        <div ref={end} />
      </div>
      <input value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey} aria-label={t('debug.console')} placeholder="›" className="px-3 py-1 border-t border-border-color font-mono text-xs text-fg-primary" />
    </div>
  )
}
