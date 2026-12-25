import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useT } from '@/i18n/useT'
import { menuOf, type MenuEntry } from '@/extensions/contributions'
import { useHostsStore, type ExtensionHost, type SourceControl } from '@/extensions/host'
import { ExtensionIcon } from './ExtensionViews'

/** Source controls other than Git, which extensions bring: below the app's own, in the same panel. */
function Control({ control }: { control: SourceControl & { host: ExtensionHost } }) {
  const t = useT()
  const { host, key, id, label, input, accept, groups } = control
  const [text, setText] = useState(input?.value ?? '')
  useEffect(() => setText(input?.value ?? ''), [input?.value])
  const entries = (menu: string, extra: object) => host.extensions.flatMap(e => menuOf(e, menu, { scmProvider: id, ...extra }))
  const buttons = (list: MenuEntry[], place: object) => list.filter(m => /^(inline|navigation)/.test(m.group)).map(m => (
    <button key={m.command.id} title={m.command.title} onClick={e => { e.stopPropagation(); host.tell('scm/command', { command: m.command.id, key, ...place }) }} className="p-0.5 rounded text-fg-secondary hover:text-fg-primary hover:bg-bg-secondary">
      {m.command.icon ? <ExtensionIcon id={m.command.extension.id} icon={m.command.icon} size={13} /> : <span className="text-[10px]">{m.command.short}</span>}
    </button>
  ))
  return (
    <div className="border-t border-border-color" data-scm={id}>
      <div className="flex items-center gap-1 px-3 h-8"><span className="flex-1 truncate text-[11px] uppercase tracking-wider text-fg-secondary">{label}</span>{buttons(entries('scm/title', {}), {})}</div>
      {input && (
        <div className="flex gap-1 px-2 pb-2">
          <input value={text} onChange={e => { setText(e.target.value); host.tell('scm/input', { key, value: e.target.value }) }} onKeyDown={e => { if (e.key === 'Enter' && e.ctrlKey) host.tell('scm/accept', { key }) }} placeholder={input.placeholder || t('git.commitPlaceholder')} className="flex-1 min-w-0 px-2 py-1 rounded bg-input-bg border border-border-color text-xs text-fg-primary" />
          {accept && <button onClick={() => host.tell('scm/accept', { key })} title={t('git.commit')} className="px-2 rounded bg-accent-blue text-white"><Check size={13} /></button>}
        </div>
      )}
      {groups.map(g => (
        <div key={g.id}>
          <div className="flex items-center gap-1 px-3 py-1 text-[10px] uppercase tracking-wider text-fg-secondary"><span className="flex-1">{g.label} ({g.resources.length})</span>{buttons(entries('scm/resourceGroup/context', { scmResourceGroup: g.id, scmResourceGroupState: g.context }), { group: g.id })}</div>
          {g.resources.map((r, index) => (
            <div key={index} onClick={() => host.tell('scm/open', { key, group: g.id, index })} title={r.tooltip} className="flex items-center gap-1 px-4 py-0.5 cursor-pointer text-xs hover:bg-bg-tertiary group">
              <span className={`flex-1 truncate ${r.faded ? 'text-fg-muted' : 'text-fg-primary'} ${r.struck ? 'line-through' : ''}`}>{r.name} <span className="text-fg-muted">{r.folder}</span></span>
              <span className="hidden group-hover:flex">{buttons(entries('scm/resourceState/context', { scmResourceGroup: g.id, scmResourceState: r.context }), { group: g.id, index })}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export default function ExtensionScm() {
  const controls = useHostsStore(s => s.scm)
  return <>{controls.map(c => <Control key={`${c.host.key}:${c.key}`} control={c} />)}</>
}
