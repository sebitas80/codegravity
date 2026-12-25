import { useState, useRef } from 'react'
import { Search, FileCode, CaseSensitive } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { useEditorStore } from '@/stores/editorStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { useT } from '@/i18n/useT'
import type { SearchResult } from '@/types'

export default function SearchPanel() {
  const t = useT()
  const workspacePath    = useSettingsStore(s => s.workspacePath)
  const setPendingReveal = useEditorStore(s => s.setPendingReveal)

  const [query,     setQuery]     = useState('')
  const [results,   setResults]   = useState<SearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const latestRef = useRef(0)

  async function search(q: string) {
    const request = ++latestRef.current
    if (!q.trim() || !workspacePath) { setResults([]); setSearching(false); return }
    setSearching(true)
    const res = await window.codegravity.searchInFiles(q, workspacePath).catch(() => ({ success: false, results: [] }))
    if (request !== latestRef.current) return // a newer search is already running
    if (res.success) setResults(res.results)
    setSearching(false)
  }

  function handleInput(e: React.ChangeEvent<HTMLInputElement>) {
    const q = e.target.value
    setQuery(q)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => search(q), 350)
  }

  async function openResult(r: SearchResult) {
    const name = r.file.split(/[\\/]/).pop() || r.file
    setPendingReveal({ path: r.file, line: r.lineNumber, column: r.column, length: query.length || 1 })
    await openFileInEditor(r.file, name)
  }

  // Group results by file
  const grouped = results.reduce<Record<string, SearchResult[]>>((acc, r) => {
    ;(acc[r.file] ??= []).push(r)
    return acc
  }, {})

  return (
    <div className="flex flex-col h-full">
      {/* Input */}
      <div className="px-2 py-2 border-b border-border-color shrink-0 space-y-1.5">
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            value={query}
            onChange={handleInput}
            placeholder={t('search.placeholder')}
            className="w-full bg-input-bg border border-border-color rounded pl-7 pr-3 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none"
          />
        </div>
        {results.length > 0 && (
          <p className="text-[10px] text-fg-muted px-0.5">
            {results.length} {results.length !== 1 ? t('search.results') : t('search.result')} {t('search.in')} {Object.keys(grouped).length} {Object.keys(grouped).length !== 1 ? t('search.files') : t('search.file')}
          </p>
        )}
      </div>

      {/* Results */}
      <div className="flex-1 overflow-y-auto text-xs">
        {searching && (
          <div className="flex items-center justify-center py-10">
            <div className="w-4 h-4 border border-fg-muted border-t-accent-blue rounded-full animate-spin" />
          </div>
        )}

        {!searching && Object.entries(grouped).map(([filePath, fileResults]) => {
          const name   = filePath.split(/[\\/]/).pop() || filePath
          const rel    = workspacePath ? filePath.replace(workspacePath, '').replace(/^[/\\]/, '') : filePath
          return (
            <div key={filePath}>
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-bg-secondary sticky top-0 z-10">
                <FileCode size={12} className="text-fg-secondary shrink-0" />
                <span className="text-fg-primary font-medium truncate" title={rel}>{name}</span>
                <span className="text-[10px] text-fg-muted ml-auto shrink-0">{fileResults.length}</span>
              </div>
              {fileResults.map((r, i) => (
                <div
                  key={i}
                  onClick={() => openResult(r)}
                  className="flex items-start gap-2 px-3 py-1 cursor-pointer hover:bg-bg-tertiary group"
                >
                  <span className="text-[10px] text-fg-muted shrink-0 mt-px w-7 text-right font-mono">{r.lineNumber}</span>
                  <span className="text-fg-secondary font-mono truncate group-hover:text-fg-primary leading-5">{r.line}</span>
                </div>
              ))}
            </div>
          )
        })}

        {!searching && query && results.length === 0 && (
          <div className="flex flex-col items-center justify-center py-10 gap-2 text-fg-muted">
            <CaseSensitive size={24} strokeWidth={1} />
            <p>{t('search.noResultsFor')} "<span className="text-fg-secondary">{query}</span>"</p>
          </div>
        )}
        {!query && (
          <div className="flex items-center justify-center py-10">
            <p className="text-fg-muted">{t('search.typeToSearch')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
