import { useEffect, useState } from 'react'
import { ArrowUpCircle, Check, Download, FileText, FolderInput, Loader2, Power, Search, Settings, Trash2, X } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { hostOf, useHostsStore } from '@/extensions/host'
import { useExtensionsStore, type InstalledExtension } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { joinPath } from '@/utils/path'
import { percentOf, useInstallStore, type InstallTask } from '@/stores/installStore'
import type { RegistryExtension } from '@/types'

type Category = '' | 'Themes' | 'Snippets'

/** The ones tried with this editor, shown first. */
const FEATURED: RegistryExtension[] = [
  { namespace: 'Anthropic', name: 'claude-code', displayName: 'Claude Code', description: 'Anthropic' },
  { namespace: 'openai', name: 'chatgpt', displayName: 'Codex', description: 'OpenAI' },
  { namespace: 'pablodelucca', name: 'pixel-agents', displayName: 'Pixel Agents', description: 'Pablo De Lucca' }
]
const idOf = (e: RegistryExtension) => `${e.namespace}.${e.name}`
export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 / 1024)).toLocaleString()} MB`

function Heading({ children }: { children: string }) {
  return <p className="px-3 pt-3 pb-1 text-[10px] uppercase tracking-wider text-fg-secondary font-medium">{children}</p>
}

function Progress({ task }: { task: InstallTask }) {
  const t = useT()
  const { progress } = task, percent = percentOf(task)
  return (
    <div className="mx-3 mt-3 space-y-1">
      <p className="truncate text-[11px] text-fg-secondary">{task.name}{progress && ` · ${t(progress.stage === 'unpack' ? 'extensions.unpacking' : 'update.downloading')} ${percent === null ? megabytes(progress.done) : `${percent}%`}`}</p>
      <div className="h-1 rounded bg-bg-tertiary overflow-hidden"><div className={`h-full bg-accent-blue ${percent === null ? 'w-1/4 animate-pulse' : ''}`} style={percent === null ? undefined : { width: `${percent}%` }} /></div>
    </div>
  )
}

/** For an extension with code: whether it's running, and what can be done with it. */
function CodeStatus({ extension }: { extension: InstalledExtension }) {
  const t = useT()
  const status = useHostsStore(s => s.status[extension.id])
  const error = useHostsStore(s => s.errors[extension.id])
  const off = useSettingsStore(s => s.disabledExtensions.includes(extension.id))
  const setEnabled = useExtensionsStore(s => s.setEnabled)
  const open = (file: string) => { const dir = hostOf(extension.id)?.dataDirOf(extension.id); if (dir) void openFileInEditor(joinPath(dir, file), file) }
  const text = off ? t('extensions.off') : status === 'running' ? t('extensions.running') : status === 'starting' ? t('extensions.starting') : status === 'failed' ? renderMessage(t, error ?? '') : status === 'needsNode' ? t('extensions.needsNode') : t('extensions.waiting')
  const button = 'text-fg-muted hover:text-fg-primary'
  return (
    <div className="flex items-start gap-2 pl-2 py-0.5 text-[11px]">
      <span className={`flex-1 min-w-0 break-words ${!off && (status === 'failed' || status === 'needsNode') ? 'text-error' : 'text-fg-muted'}`}>{text}</span>
      {hostOf(extension.id)?.dataDirOf(extension.id) && !off && <>
        <button onClick={() => open('settings.json')} title={t('settings.title')} className={button}><Settings size={12} /></button>
        <button onClick={() => open('extension.log')} title={t('extensions.log')} className={button}><FileText size={12} /></button>
      </>}
      <button onClick={() => void setEnabled(extension.id, off)} title={t(off ? 'extensions.enable' : 'extensions.disable')} className={button}><Power size={12} className={off ? '' : 'text-success'} /></button>
    </div>
  )
}

export default function ExtensionsPanel() {
  const t = useT()
  const { installed, applyTheme, applyIconTheme } = useExtensionsStore()
  const inUse = useSettingsStore(s => s.extensionTheme)
  const iconsInUse = useSettingsStore(s => s.iconTheme)
  const needsNode = useHostsStore(s => Object.values(s.status).includes('needsNode'))
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category>('')
  const [found, setFound] = useState<RegistryExtension[] | null>(null)
  const [error, setError] = useState('')
  const { tasks, errors, newer, install, installFile, remove, getNode, dismiss, lookForUpdates } = useInstallStore()

  /** Errors of the backend that have a translation come as "t:key". */
  const explain = (err: string) => renderMessage(t, err)

  useEffect(() => {
    let stale = false
    setFound(null)
    setError('')
    const timer = setTimeout(async () => {
      const words = query.trim()
      // Without words the registry lists the most downloaded, which for snippets are big extensions that only bring a few.
      const res = await window.codegravity.extSearch(words || (category === 'Snippets' ? 'snippets' : ''), category)
      if (stale) return
      setFound(res.success ? res.extensions.filter(e => !e.deprecated) : [])
      if (!res.success) setError(explain(res.error))
    }, query ? 350 : 0)
    return () => { stale = true; clearTimeout(timer) }
  }, [query, category])

  const versions = installed.map(e => `${e.id}|${e.version}`).join()
  useEffect(lookForUpdates, [versions, lookForUpdates])

  async function apply(id: string, path: string | null, icons: boolean) {
    setError('')
    await (icons ? applyIconTheme : applyTheme)(id, path).catch(err => setError(explain(String(err?.message ?? err))))
  }

  const words = query.trim().toLowerCase()
  const mine = installed.filter(e => `${e.name} ${e.id}`.toLowerCase().includes(words))
  const isNew = (e: RegistryExtension) => !installed.some(i => i.id.toLowerCase() === idOf(e).toLowerCase())
  const featured = category === '' && !words ? FEATURED.filter(isNew) : []
  const others = found?.filter(e => isNew(e) && !featured.some(f => idOf(f) === idOf(e)))

  const row = (e: RegistryExtension) => {
    const id = idOf(e)
    return (
      <div key={id} className="flex items-start gap-2 px-3 py-1.5 hover:bg-bg-tertiary" title={id}>
        <div className="flex-1 min-w-0">
          <p className="truncate text-xs text-fg-primary">{e.displayName || e.name}</p>
          <p className="line-clamp-2 text-[11px] text-fg-muted leading-snug">{e.description}</p>
          {e.downloadCount !== undefined && <p className="text-[10px] text-fg-muted truncate">{e.namespace} · {e.downloadCount.toLocaleString()} ↓</p>}
        </div>
        <button
          onClick={() => void install(id, e.displayName || e.name)}
          disabled={!!tasks[id]}
          title={t('extensions.install')}
          className="mt-0.5 p-1 rounded bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-50"
        >
          {tasks[id] ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      <div className="px-2 py-2 border-b border-border-color shrink-0 space-y-2">
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('extensions.placeholder')}
            className="w-full bg-input-bg border border-border-color rounded pl-7 pr-3 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none"
          />
        </div>
        <div className="flex items-center gap-1">
          {(['', 'Themes', 'Snippets'] as const).map(c => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`px-2 py-0.5 rounded text-[11px] ${category === c ? 'bg-accent-blue text-white' : 'text-fg-secondary hover:text-fg-primary'}`}
            >
              {t(c === '' ? 'extensions.all' : c === 'Themes' ? 'extensions.themes' : 'extensions.snippets')}
            </button>
          ))}
          <button
            onClick={() => void installFile()}
            title={t('extensions.fromFile')}
            className="ml-auto p-1 text-fg-secondary hover:text-fg-primary"
          >
            <FolderInput size={13} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        {error && <p className="mx-3 mt-3 text-[11px] text-error leading-relaxed">{error}</p>}
        {errors.map(e => (
          <p key={e.id} className="flex items-start gap-2 mx-3 mt-3 text-[11px] text-error leading-relaxed">
            <span className="flex-1 min-w-0 break-words">{e.name}: {explain(e.error)}</span>
            <button onClick={() => dismiss(e.id)} title={t('editor.close')}><X size={12} /></button>
          </p>
        ))}
        {Object.values(tasks).map(task => <Progress key={task.id} task={task} />)}
        {needsNode && (
          <div className="mx-3 mt-3 p-2.5 rounded border border-border-color space-y-2">
            <p className="text-[11px] text-fg-secondary leading-relaxed">{t('extensions.needsNode')}</p>
            <button onClick={() => void getNode()} disabled={!!tasks.node} className="px-2.5 py-1 rounded text-[11px] bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-50">{t('extensions.getNode')}</button>
          </div>
        )}

        {mine.length > 0 && <Heading>{t('extensions.installed')}</Heading>}
        {mine.map(e => (
          <div key={e.id} className="px-3 py-1.5 group">
            <div className="flex items-center gap-2">
              <p className="flex-1 min-w-0 truncate text-xs text-fg-primary" title={e.description}>{e.name}</p>
              <span className="text-[10px] text-fg-muted">{e.version}</span>
              {newer[e.id] && newer[e.id] !== e.version && (
                <button onClick={() => void install(e.id, e.name, true)} disabled={!!tasks[e.id]} title={`${t('extensions.update')} ${newer[e.id]}`} className="text-accent-blue hover:text-accent-blue-hover disabled:opacity-50"><ArrowUpCircle size={12} /></button>
              )}
              <button onClick={() => void remove(e.id, e.name)} disabled={!!tasks[e.id]} title={t('extensions.remove')} className="text-fg-muted hover:text-error">
                {tasks[e.id] ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              </button>
            </div>
            {e.code && <CodeStatus extension={e} />}
            {[...e.themes.map(x => ({ ...x, icons: false })), ...e.iconThemes.map(x => ({ ...x, icons: true }))].map(theme => {
              const active = (theme.icons ? iconsInUse : inUse) === `${e.id}|${theme.path}`
              return (
                <button
                  key={theme.path}
                  onClick={() => void apply(e.id, active ? null : theme.path, theme.icons)}
                  className={`flex items-center gap-1.5 w-full pl-2 py-1 text-[11px] text-left rounded hover:bg-bg-tertiary ${active ? 'text-fg-primary' : 'text-fg-secondary'}`}
                >
                  <Check size={11} className={active ? 'text-success' : 'invisible'} />
                  <span className="truncate">{theme.label}{theme.icons && ` (${t('extensions.icons')})`}</span>
                </button>
              )
            })}
            {e.pack.length > 0 && <p className="pl-2 py-0.5 text-[11px] text-fg-muted">{t('extensions.pack')}: {e.pack.map(id => installed.find(i => i.id.toLowerCase() === id.toLowerCase())?.name ?? id).join(', ')}</p>}
            {Object.keys(e.languages).length > 0 && <p className="pl-2 py-0.5 text-[11px] text-fg-muted truncate">{t('extensions.languages')}: {[...new Set(Object.values(e.languages))].join(', ')}</p>}
            {e.snippets.length > 0 && (
              <p className="pl-2 py-0.5 text-[11px] text-fg-muted truncate">
                {t('extensions.snippets')}: {[...new Set(e.snippets.map(s => s.language).filter(Boolean))].join(', ')}
              </p>
            )}
          </div>
        ))}

        {featured.length > 0 && <Heading>{t('extensions.featured')}</Heading>}
        {featured.map(row)}

        <Heading>Open VSX</Heading>
        {!others && <Loader2 size={14} className="mx-3 my-2 animate-spin text-fg-muted" />}
        {others?.length === 0 && !error && <p className="px-3 py-1 text-xs text-fg-muted">{t('extensions.none')}</p>}
        {others?.map(row)}
        <p className="px-3 pt-3 text-[11px] text-fg-muted leading-relaxed">{t('extensions.about')}</p>
      </div>
    </div>
  )
}
