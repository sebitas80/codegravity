import { useEffect, useState } from 'react'
import { ArrowUpCircle, Check, Download, FileText, FolderInput, Loader2, Power, Search, Settings, Trash2 } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { hostOf, restartHosts, useHostsStore } from '@/extensions/host'
import { useExtensionsStore, type InstalledExtension } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { joinPath } from '@/utils/path'
import type { ExtensionDetails, InstallProgress, RegistryExtension } from '@/types'
import Dialog from './Dialog'

type Category = '' | 'Themes' | 'Snippets'
type Details = Extract<ExtensionDetails, { success: true }>

/** The ones tried with this editor, shown first. */
const FEATURED: RegistryExtension[] = [
  { namespace: 'Anthropic', name: 'claude-code', displayName: 'Claude Code', description: 'Anthropic' },
  { namespace: 'openai', name: 'chatgpt', displayName: 'Codex', description: 'OpenAI' },
  { namespace: 'pablodelucca', name: 'pixel-agents', displayName: 'Pixel Agents', description: 'Pablo De Lucca' }
]
const idOf = (e: RegistryExtension) => `${e.namespace}.${e.name}`
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 / 1024)).toLocaleString()} MB`

function Heading({ children }: { children: string }) {
  return <p className="px-3 pt-3 pb-1 text-[10px] uppercase tracking-wider text-fg-secondary font-medium">{children}</p>
}

/** For an extension with code: whether it's running, and what can be done with it. */
function CodeStatus({ extension }: { extension: InstalledExtension }) {
  const t = useT()
  const status = useHostsStore(s => s.status[extension.id])
  const error = useHostsStore(s => s.errors[extension.id])
  const off = useSettingsStore(s => s.disabledExtensions.includes(extension.id))
  const setEnabled = useExtensionsStore(s => s.setEnabled)
  const open = (file: string) => { const dir = hostOf(extension.id)?.dataDir; if (dir) void openFileInEditor(joinPath(dir, file), file) }
  const text = off ? t('extensions.off') : status === 'running' ? t('extensions.running') : status === 'starting' ? t('extensions.starting') : status === 'failed' ? renderMessage(t, error ?? '') : status === 'needsNode' ? t('extensions.needsNode') : t('extensions.waiting')
  const button = 'text-fg-muted hover:text-fg-primary'
  return (
    <div className="flex items-start gap-2 pl-2 py-0.5 text-[11px]">
      <span className={`flex-1 min-w-0 break-words ${!off && (status === 'failed' || status === 'needsNode') ? 'text-error' : 'text-fg-muted'}`}>{text}</span>
      {hostOf(extension.id)?.dataDir && !off && <>
        <button onClick={() => open('settings.json')} title={t('settings.title')} className={button}><Settings size={12} /></button>
        <button onClick={() => open('extension.log')} title={t('extensions.log')} className={button}><FileText size={12} /></button>
      </>}
      <button onClick={() => void setEnabled(extension.id, off)} title={t(off ? 'extensions.enable' : 'extensions.disable')} className={button}><Power size={12} className={off ? '' : 'text-success'} /></button>
    </div>
  )
}

export default function ExtensionsPanel() {
  const t = useT()
  const { installed, applyTheme, applyIconTheme, install, installFile, remove } = useExtensionsStore()
  const inUse = useSettingsStore(s => s.extensionTheme)
  const iconsInUse = useSettingsStore(s => s.iconTheme)
  const needsNode = useHostsStore(s => Object.values(s.status).includes('needsNode'))
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category>('')
  const [found, setFound] = useState<RegistryExtension[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [progress, setProgress] = useState<InstallProgress | null>(null)
  const [asking, setAsking] = useState<{ details: Details; go: (code: boolean) => void } | null>(null)
  const [newer, setNewer] = useState<Record<string, string>>({})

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

  // Those with code get new versions often, and may stop working with their service if they fall behind.
  const versions = installed.filter(e => e.code).map(e => `${e.id}|${e.version}`).join()
  useEffect(() => {
    for (const entry of versions.split(',').filter(Boolean)) {
      const [id, version] = entry.split('|')
      void window.codegravity.extDetails(id).then(d => { if (d.success && d.version && d.version !== version) setNewer(n => ({ ...n, [id]: d.version })) })
    }
  }, [versions])

  async function run(id: string, action: () => Promise<string | void>) {
    setBusy(id)
    setError('')
    const err = await action().catch(e => String(e))
    if (err) setError(explain(err))
    setBusy('')
    setProgress(null)
  }

  /** One that runs code is only installed if the user agrees, knowing what it means. */
  async function consider(id: string, details: Promise<ExtensionDetails>, go: (code: boolean) => Promise<string | undefined>, agreed = false) {
    await run(id, async () => {
      const d = agreed ? null : await details
      if (d && !d.success) return d.error
      if (d?.code) { setAsking({ details: d, go: code => { setAsking(null); void run(id, () => go(code)) } }); return }
      return go(agreed)
    })
  }
  const add = (id: string) => consider(id, window.codegravity.extDetails(id), code => install(id, code, setProgress))
  async function addFile() {
    const { path } = await window.codegravity.extPickFile()
    if (path) await consider('file', window.codegravity.extDetailsFile(path), code => installFile(path, code, setProgress))
  }

  async function getNode() {
    const res = await window.codegravity.nodeInstall(setProgress)
    if (res.success) await restartHosts()
    return res.error
  }

  const words = query.trim().toLowerCase()
  const mine = installed.filter(e => `${e.name} ${e.id}`.toLowerCase().includes(words))
  const isNew = (e: RegistryExtension) => !installed.some(i => i.id.toLowerCase() === idOf(e).toLowerCase())
  const featured = category === '' && !words ? FEATURED.filter(isNew) : []
  const others = found?.filter(e => isNew(e) && !featured.some(f => idOf(f) === idOf(e)))
  const percent = progress?.total ? Math.floor(progress.done / progress.total * 100) : null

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
          onClick={() => void add(id)}
          disabled={!!busy}
          title={t('extensions.install')}
          className="mt-0.5 p-1 rounded bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-50"
        >
          {busy === id ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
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
            onClick={() => void addFile()}
            disabled={!!busy}
            title={t('extensions.fromFile')}
            className="ml-auto p-1 text-fg-secondary hover:text-fg-primary"
          >
            <FolderInput size={13} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        {error && <p className="mx-3 mt-3 text-[11px] text-error leading-relaxed">{error}</p>}
        {progress && (
          <div className="mx-3 mt-3 space-y-1">
            <p className="text-[11px] text-fg-secondary">{t(progress.stage === 'unpack' ? 'extensions.unpacking' : 'update.downloading')} {percent === null ? megabytes(progress.done) : `${percent}%`}</p>
            <div className="h-1 rounded bg-bg-tertiary overflow-hidden"><div className="h-full bg-accent-blue" style={{ width: `${percent ?? 0}%` }} /></div>
          </div>
        )}
        {needsNode && (
          <div className="mx-3 mt-3 p-2.5 rounded border border-border-color space-y-2">
            <p className="text-[11px] text-fg-secondary leading-relaxed">{t('extensions.needsNode')}</p>
            <button onClick={() => void run('node', getNode)} disabled={!!busy} className="px-2.5 py-1 rounded text-[11px] bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-50">{t('extensions.getNode')}</button>
          </div>
        )}

        {mine.length > 0 && <Heading>{t('extensions.installed')}</Heading>}
        {mine.map(e => (
          <div key={e.id} className="px-3 py-1.5 group">
            <div className="flex items-center gap-2">
              <p className="flex-1 min-w-0 truncate text-xs text-fg-primary" title={e.description}>{e.name}</p>
              <span className="text-[10px] text-fg-muted">{e.version}</span>
              {newer[e.id] && newer[e.id] !== e.version && (
                <button onClick={() => void consider(e.id, Promise.reject(), () => install(e.id, true, setProgress), true)} disabled={!!busy} title={`${t('extensions.update')} ${newer[e.id]}`} className="text-accent-blue hover:text-accent-blue-hover disabled:opacity-50"><ArrowUpCircle size={12} /></button>
              )}
              <button onClick={() => void run(e.id, () => remove(e.id))} disabled={!!busy} title={t('extensions.remove')} className="text-fg-muted hover:text-error">
                {busy === e.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              </button>
            </div>
            {e.code && <CodeStatus extension={e} />}
            {[...e.themes.map(x => ({ ...x, icons: false })), ...e.iconThemes.map(x => ({ ...x, icons: true }))].map(theme => {
              const active = (theme.icons ? iconsInUse : inUse) === `${e.id}|${theme.path}`
              return (
                <button
                  key={theme.path}
                  onClick={() => void run(theme.path, () => (theme.icons ? applyIconTheme : applyTheme)(e.id, active ? null : theme.path))}
                  className={`flex items-center gap-1.5 w-full pl-2 py-1 text-[11px] text-left rounded hover:bg-bg-tertiary ${active ? 'text-fg-primary' : 'text-fg-secondary'}`}
                >
                  <Check size={11} className={active ? 'text-success' : 'invisible'} />
                  <span className="truncate">{theme.label}{theme.icons && ` (${t('extensions.icons')})`}</span>
                </button>
              )
            })}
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

      {asking && (
        <Dialog
          title={`${asking.details.name ?? ''} ${asking.details.version}`}
          message={[`${asking.details.publisher}${asking.details.size ? ` · ${megabytes(asking.details.size)}` : ''}`, t('extensions.codeWarning')].join('\n\n')}
          onClose={() => setAsking(null)}
          buttons={[{ label: t('dialog.cancel'), onClick: () => setAsking(null) }, ...(asking.details.data ? [{ label: t('extensions.onlyThemes'), onClick: () => asking.go(false) }] : []), { label: t('extensions.install'), variant: 'primary', onClick: () => asking.go(true) }]}
        />
      )}
    </div>
  )
}
