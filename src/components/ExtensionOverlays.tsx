import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Info, Loader2, X, XCircle } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { hostOf, useHostsStore, type Notice, type PickItem, type Prompt } from '@/extensions/host'
import { keybindingsOf, keyName, paletteOf } from '@/extensions/contributions'
import { matches } from '@/extensions/when'
import { useEditorStore } from '@/stores/editorStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import Dialog from './Dialog'
import { IconText } from './ExtensionViews'

/** What extensions show over the window: messages, lists to choose from and questions. And the command palette. */

function Toast({ notice }: { notice: Notice }) {
  const t = useT()
  // One with nothing to answer goes away by itself.
  useEffect(() => {
    if (notice.buttons.length || notice.level === 'error') return
    const timer = setTimeout(() => notice.answer(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])
  const Icon = notice.level === 'error' ? XCircle : notice.level === 'warning' ? AlertTriangle : Info
  return (
    <div role="alert" className="w-[380px] p-3 rounded-lg border border-border-color bg-bg-secondary shadow-2xl">
      <div className="flex gap-2">
        <Icon size={15} className={`mt-0.5 shrink-0 ${notice.level === 'error' ? 'text-error' : 'text-accent-blue'}`} />
        <p className="flex-1 min-w-0 max-h-40 overflow-y-auto text-xs leading-relaxed text-fg-primary whitespace-pre-line break-words select-text">{notice.message}</p>
        <button onClick={() => notice.answer(null)} title={t('editor.close')} className="self-start text-fg-muted hover:text-fg-primary"><X size={13} /></button>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <span className="flex-1 truncate text-[10px] text-fg-muted">{notice.extension}</span>
        {notice.buttons.map((label, i) => (
          <button key={i} onClick={() => notice.answer(i)} className={`px-2.5 py-1 rounded text-[11px] ${i ? 'bg-input-bg border border-border-color text-fg-primary' : 'bg-accent-blue text-white hover:bg-accent-blue-hover'}`}>{label}</button>
        ))}
      </div>
    </div>
  )
}

function Panel({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[10001]" onMouseDown={onClose}>
      <div onMouseDown={e => e.stopPropagation()} className="absolute left-1/2 top-10 w-[600px] max-w-[90vw] -translate-x-1/2 p-2 rounded-lg border border-border-color bg-bg-secondary shadow-2xl">{children}</div>
    </div>
  )
}
const INPUT = 'w-full bg-input-bg border border-border-color rounded px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none'

export function Picker({ items, title, placeholder, many, onAnswer }: { items: PickItem[]; title?: string; placeholder?: string; many?: boolean; onAnswer: (chosen: number[] | null) => void }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [checked, setChecked] = useState(() => new Set(items.flatMap((item, i) => item.picked ? [i] : [])))
  const list = useRef<HTMLDivElement>(null)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = items.map((item, index) => ({ item, index })).filter(({ item }) => !words.length ? true : !item.separator && words.every(w => `${item.label} ${item.description ?? ''} ${item.detail ?? ''}`.toLowerCase().includes(w)))
  const choices = shown.filter(s => !s.item.separator)
  const current = choices[Math.min(at, choices.length - 1)]?.index
  useEffect(() => { list.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' }) }, [current])

  const toggle = (i: number) => { const next = new Set(checked); if (!next.delete(i)) next.add(i); setChecked(next) }
  const choose = (i: number) => many ? toggle(i) : onAnswer([i])
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') onAnswer(null)
    else if (e.key === 'ArrowDown') setAt(Math.min(at + 1, choices.length - 1))
    else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
    else if (e.key === 'Enter') { if (many) onAnswer([...checked].sort((a, b) => a - b)); else if (current !== undefined) onAnswer([current]) }
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <Panel onClose={() => onAnswer(null)}>
      <div onKeyDown={onKey}>
        {title && <p className="px-1 pb-1.5 text-xs font-medium text-fg-primary">{title}</p>}
        <input autoFocus value={query} onChange={e => { setQuery(e.target.value); setAt(0) }} placeholder={placeholder} className={INPUT} />
        <div ref={list} role="listbox" className="mt-1.5 max-h-[50vh] overflow-y-auto">
          {shown.map(({ item, index }) => item.separator
            ? <p key={index} className="px-2 pt-2 pb-0.5 text-[10px] uppercase tracking-wider text-fg-muted">{item.label}</p>
            : (
              <button key={index} role="option" aria-selected={index === current} data-current={index === current || undefined} onClick={() => choose(index)} className={`flex items-start gap-2 w-full px-2 py-1 rounded text-left text-xs text-fg-primary ${index === current ? 'bg-bg-selection' : 'hover:bg-bg-tertiary'}`}>
                {many && <Check size={12} className={`mt-0.5 ${checked.has(index) ? '' : 'invisible'}`} />}
                <span className="min-w-0 flex-1">
                  <IconText text={item.label} /> {item.description && <span className="text-fg-muted">{item.description}</span>}
                  {item.detail && <span className="block truncate text-[11px] text-fg-muted">{item.detail}</span>}
                </span>
              </button>
            ))}
          {choices.length === 0 && <p className="px-2 py-1 text-xs text-fg-muted">{t('extensions.none')}</p>}
        </div>
        {many && <button onClick={() => onAnswer([...checked].sort((a, b) => a - b))} className="mt-2 px-3 py-1 rounded text-xs bg-accent-blue text-white">{t('dialog.ok')}</button>}
      </div>
    </Panel>
  )
}

function Question({ prompt }: { prompt: Prompt }) {
  const [value, setValue] = useState(prompt.value ?? '')
  if (prompt.kind === 'pick') return <Picker items={prompt.items ?? []} title={prompt.title} placeholder={prompt.placeholder} many={prompt.many} onAnswer={prompt.answer} />
  return (
    <Panel onClose={() => prompt.answer(null)}>
      {prompt.title && <p className="px-1 pb-1.5 text-xs font-medium text-fg-primary">{prompt.title}</p>}
      <input
        autoFocus type={prompt.password ? 'password' : 'text'} value={value} placeholder={prompt.placeholder} className={INPUT}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') prompt.answer(value); if (e.key === 'Escape') prompt.answer(null) }}
      />
      {prompt.prompt && <p className="px-1 pt-1.5 text-[11px] text-fg-secondary">{prompt.prompt}</p>}
    </Panel>
  )
}

const running = () => {
  const off = useSettingsStore.getState().disabledExtensions
  return useExtensionsStore.getState().installed.filter(e => e.code && !off.includes(e.id))
}

/** The extensions' commands and the code editor's, in one list. */
function Palette() {
  const t = useT()
  const [actions, setActions] = useState<{ id: string; label: string; run: () => unknown }[]>([])
  useEffect(() => { void import('@/lib/monacoRef').then(m => setActions(m.editorActions())) }, [])
  const own = running().flatMap(paletteOf)
  const items = [...own.map(c => ({ label: c.title, description: c.extension.name })), ...actions.map(a => ({ label: a.label }))]
  return (
    <Picker
      items={items}
      placeholder={t('menu.commandPalette')}
      onAnswer={chosen => {
        useEditorStore.setState({ paletteOpen: false })
        if (!chosen) return
        const [i] = chosen
        if (i < own.length) void hostOf(own[i].extension.id)?.run(own[i].id)
        else setTimeout(() => actions[i - own.length].run())
      }}
    />
  )
}

/** The extensions' keyboard shortcuts, one or two keys long. */
function useKeybindings() {
  const installed = useExtensionsStore(s => s.installed)
  const off = useSettingsStore(s => s.disabledExtensions)
  useEffect(() => {
    // The last one written wins, as in VS Code.
    const all = running().flatMap(keybindingsOf).reverse()
    if (!all.length) return
    let first = '', until = 0
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || /^(Control|Shift|Alt|Meta)$/.test(e.key)) return
      const key = keyName(e), before = Date.now() < until ? first : ''
      first = ''
      const usable = all.filter(k => matches(k.when))
      const found = usable.find(k => before ? k.keys.length === 2 && k.keys[0] === before && k.keys[1] === key : k.keys.length === 1 && k.keys[0] === key)
      if (found) {
        e.preventDefault()
        e.stopPropagation()
        void hostOf(found.extension.id)?.run(found.command, found.args === undefined ? [] : [found.args])
      } else if (!before && usable.some(k => k.keys.length === 2 && k.keys[0] === key)) { first = key; until = Date.now() + 3000 }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [installed, off])
}

export default function ExtensionOverlays() {
  const t = useT()
  const notices = useHostsStore(s => s.notices)
  const prompt = useHostsStore(s => s.prompts[0])
  const progress = useHostsStore(s => s.progress)
  const palette = useEditorStore(s => s.paletteOpen)
  useKeybindings()
  const modal = notices.find(n => n.modal)
  return (
    <>
      <div className="fixed right-3 bottom-8 z-[9998] flex flex-col gap-2">
        {progress.map(p => (
          <div key={p.key} className="flex items-center gap-2 max-w-[380px] px-3 py-2 rounded-lg border border-border-color bg-bg-secondary shadow-xl text-xs text-fg-primary">
            <Loader2 size={13} className="animate-spin shrink-0 text-accent-blue" /><span className="truncate">{p.text}</span>
          </div>
        ))}
        {notices.filter(n => !n.modal).slice(-4).map(n => <Toast key={n.key} notice={n} />)}
      </div>
      {modal && (
        <Dialog
          title={modal.extension}
          message={[modal.message, modal.detail].filter(Boolean).join('\n\n')}
          onClose={() => modal.answer(null)}
          buttons={[
            { label: t(modal.buttons.length ? 'dialog.cancel' : 'dialog.ok'), onClick: () => modal.answer(null) },
            ...modal.buttons.map((label, i) => ({ label, variant: i ? 'default' as const : 'primary' as const, onClick: () => modal.answer(i) }))
          ]}
        />
      )}
      {prompt && <Question key={prompt.key} prompt={prompt} />}
      {palette && <Palette />}
    </>
  )
}
