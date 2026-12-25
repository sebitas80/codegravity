import { useEffect, useState } from 'react'
import { Check, Download, FolderInput, Loader2, Search, Trash2 } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { RegistryExtension } from '@/types'

type Category = 'Themes' | 'Snippets'

function Heading({ children }: { children: string }) {
  return <p className="px-3 pt-3 pb-1 text-[10px] uppercase tracking-wider text-fg-secondary font-medium">{children}</p>
}

export default function ExtensionsPanel() {
  const t = useT()
  const { installed, applyTheme, install, installFile, remove } = useExtensionsStore()
  const inUse = useSettingsStore(s => s.extensionTheme)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category>('Themes')
  const [found, setFound] = useState<RegistryExtension[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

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

  async function run(id: string, action: () => Promise<string | void>) {
    setBusy(id)
    setError('')
    const err = await action().catch(e => String(e))
    if (err) setError(explain(err))
    setBusy('')
  }

  const words = query.trim().toLowerCase()
  const mine = installed.filter(e => `${e.name} ${e.id}`.toLowerCase().includes(words))
  const others = found?.filter(e => !installed.some(i => i.id.toLowerCase() === `${e.namespace}.${e.name}`.toLowerCase()))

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
          {(['Themes', 'Snippets'] as const).map(c => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`px-2 py-0.5 rounded text-[11px] ${category === c ? 'bg-accent-blue text-white' : 'text-fg-secondary hover:text-fg-primary'}`}
            >
              {t(c === 'Themes' ? 'extensions.themes' : 'extensions.snippets')}
            </button>
          ))}
          <button
            onClick={() => void run('file', installFile)}
            title={t('extensions.fromFile')}
            className="ml-auto p-1 text-fg-secondary hover:text-fg-primary"
          >
            <FolderInput size={13} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        {error && <p className="mx-3 mt-3 text-[11px] text-error leading-relaxed">{error}</p>}

        {mine.length > 0 && <Heading>{t('extensions.installed')}</Heading>}
        {mine.map(e => (
          <div key={e.id} className="px-3 py-1.5 group">
            <div className="flex items-center gap-2">
              <p className="flex-1 min-w-0 truncate text-xs text-fg-primary" title={e.description}>{e.name}</p>
              <span className="text-[10px] text-fg-muted">{e.version}</span>
              <button onClick={() => void run(e.id, () => remove(e.id))} title={t('extensions.remove')} className="text-fg-muted hover:text-error">
                {busy === e.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              </button>
            </div>
            {e.themes.map(theme => {
              const active = inUse === `${e.id}|${theme.path}`
              return (
                <button
                  key={theme.path}
                  onClick={() => void run(theme.path, () => applyTheme(e.id, active ? null : theme.path))}
                  className={`flex items-center gap-1.5 w-full pl-2 py-1 text-[11px] text-left rounded hover:bg-bg-tertiary ${active ? 'text-fg-primary' : 'text-fg-secondary'}`}
                >
                  <Check size={11} className={active ? 'text-success' : 'invisible'} />
                  <span className="truncate">{theme.label}</span>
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

        <Heading>Open VSX</Heading>
        {!others && <Loader2 size={14} className="mx-3 my-2 animate-spin text-fg-muted" />}
        {others?.length === 0 && !error && <p className="px-3 py-1 text-xs text-fg-muted">{t('extensions.none')}</p>}
        {others?.map(e => {
          const id = `${e.namespace}.${e.name}`
          return (
            <div key={id} className="flex items-start gap-2 px-3 py-1.5 hover:bg-bg-tertiary" title={id}>
              <div className="flex-1 min-w-0">
                <p className="truncate text-xs text-fg-primary">{e.displayName || e.name}</p>
                <p className="line-clamp-2 text-[11px] text-fg-muted leading-snug">{e.description}</p>
                <p className="text-[10px] text-fg-muted truncate">{e.namespace} · {(e.downloadCount ?? 0).toLocaleString()} ↓</p>
              </div>
              <button
                onClick={() => void run(id, () => install(id))}
                disabled={!!busy}
                title={t('extensions.install')}
                className="mt-0.5 p-1 rounded bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-50"
              >
                {busy === id ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
              </button>
            </div>
          )
        })}
        <p className="px-3 pt-3 text-[11px] text-fg-muted leading-relaxed">{t('extensions.about')}</p>
      </div>
    </div>
  )
}
