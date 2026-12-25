import { useState } from 'react'
import { Bug, CheckCircle2, ChevronDown, ChevronRight, Circle, CircleSlash, Loader2, Play, RefreshCw, Square, XCircle } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { useHostsStore, type ExtensionHost, type TestController, type TestItem } from '@/extensions/host'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { useEditorStore } from '@/stores/editorStore'
import { basename } from '@/utils/path'

type Controller = TestController & { host: ExtensionHost }
const BUTTON = 'p-0.5 rounded text-fg-secondary hover:text-fg-primary hover:bg-bg-secondary'
const ICONS = { passed: [CheckCircle2, 'text-success'], failed: [XCircle, 'text-error'], running: [Loader2, 'animate-spin text-accent-blue'], queued: [Circle, 'text-accent-blue'], skipped: [CircleSlash, 'text-fg-muted'] } as const

/** A folder's state is the most telling one of what is inside. */
function stateOf(item: TestItem): TestItem['state'] {
  if (item.state) return item.state
  const inside = item.children.map(stateOf)
  return (['failed', 'running', 'queued', 'passed', 'skipped'] as const).find(s => inside.includes(s))
}

function Item({ controller, item, depth }: { controller: Controller; item: TestItem; depth: number }) {
  const [open, setOpen] = useState(depth < 1)
  const state = stateOf(item), [Icon, color] = state ? ICONS[state] : [Circle, 'text-fg-faint'], inside = item.children.length > 0 || item.more
  async function show() {
    if (!item.path) return
    await openFileInEditor(item.path, basename(item.path))
    useEditorStore.getState().setPendingReveal({ path: item.path, line: (item.line ?? 0) + 1, column: 0, length: 0 })
  }
  return (
    <>
      <div className="flex items-center gap-1 pr-2 py-0.5 text-xs group hover:bg-bg-tertiary" style={{ paddingLeft: 6 + depth * 12 }}>
        <button onClick={() => { setOpen(!open); if (!open && item.more) controller.host.tell('tests/more', { key: controller.key, item: item.key }) }} className={`w-3 shrink-0 text-fg-secondary ${inside ? '' : 'invisible'}`}>{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</button>
        {item.busy ? <Loader2 size={12} className="shrink-0 animate-spin text-fg-muted" /> : <Icon size={12} className={`shrink-0 ${color}`} />}
        <button onClick={() => void show()} title={item.message ?? item.label} className="flex-1 min-w-0 truncate text-left text-fg-primary">{item.label} <span className="text-fg-muted">{item.description}{item.duration !== undefined && ` ${Math.round(item.duration)} ms`}</span></button>
        {controller.profiles.filter(p => p.kind < 3).slice(0, 4).map(p => <button key={p.key} title={p.label} onClick={() => controller.host.tell('tests/run', { key: controller.key, profile: p.key, item: item.key })} className={`${BUTTON} opacity-0 group-hover:opacity-100`}>{p.kind === 2 ? <Bug size={12} /> : <Play size={12} />}</button>)}
      </div>
      {item.message && state === 'failed' && <p className="pr-2 pb-1 max-h-32 overflow-y-auto font-mono text-[11px] text-error whitespace-pre-wrap break-words select-text" style={{ paddingLeft: 24 + depth * 12 }}>{item.message}</p>}
      {open && item.children.map(c => <Item key={c.key} controller={controller} item={c} depth={depth + 1} />)}
    </>
  )
}

export default function TestsPanel() {
  const t = useT()
  const tests = useHostsStore(s => s.tests)
  return (
    <div className="h-full overflow-y-auto" data-panel="tests">
      {tests.map(c => (
        <div key={`${c.host.key}:${c.key}`} className="pb-2 border-b border-border-color">
          <div className="flex items-center gap-1 h-8 px-2">
            <span className="flex-1 truncate text-[11px] uppercase tracking-wider text-fg-secondary">{c.label}</span>
            {c.profiles.filter(p => p.kind < 3).map(p => <button key={p.key} title={`${t('tests.runAll')}: ${p.label}`} onClick={() => c.host.tell('tests/run', { key: c.key, profile: p.key })} className={BUTTON}>{p.kind === 2 ? <Bug size={13} /> : <Play size={13} />}</button>)}
            <button title={t('debug.stop')} onClick={() => c.host.tell('tests/stop', { key: c.key })} className={BUTTON}><Square size={12} /></button>
            {c.refresh && <button title={t('git.refresh')} onClick={() => c.host.tell('tests/refresh', { key: c.key })} className={BUTTON}><RefreshCw size={12} /></button>}
          </div>
          {c.items.length ? c.items.map(i => <Item key={i.key} controller={c} item={i} depth={0} />) : <p className="px-3 text-xs text-fg-muted">{t('tests.none')}</p>}
        </div>
      ))}
    </div>
  )
}
