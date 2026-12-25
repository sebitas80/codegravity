import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Home, ArrowRight, Loader2 } from 'lucide-react'
import { useT } from '@/i18n/useT'
import type { FileDiff } from '@/utils/diffFile'

interface Props {
  /** Folder the changes were applied in, which may no longer be the open one. */
  workspacePath: string
  diffs: FileDiff[]
  htmlPath: string
  onClose: () => void
}

function normPath(p: string) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

export default function LivePreviewModal({ workspacePath, diffs, htmlPath, onClose }: Props) {
  const t = useT()
  const [port, setPort] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [path, setPath] = useState(normPath(htmlPath))
  const [inputValue, setInputValue] = useState(normPath(htmlPath))
  const beforeRef = useRef<HTMLIFrameElement>(null)
  const afterRef = useRef<HTMLIFrameElement>(null)

  const { before, after } = useMemo(() => {
    const before: Record<string, string> = {}
    const after: Record<string, string> = {}
    for (const d of diffs) {
      before[normPath(d.path)] = d.oldContent
      after[normPath(d.path)] = d.newContent
    }
    return { before, after }
  }, [diffs])

  useEffect(() => {
    let cancelled = false
    void window.codegravity.recordPreviewStart(workspacePath, before, after).then(res => {
      if (cancelled) return
      if (res.success) setPort(res.port)
      else setError(res.error ?? t('liveServer.previewFailed'))
    })
    return () => {
      cancelled = true
      void window.codegravity.recordPreviewStop()
    }
  }, [workspacePath, before, after])

  function navigate(target: string) {
    const clean = normPath(target) || 'index.html'
    setPath(clean)
    setInputValue(clean)
  }

  function goHome() {
    navigate(htmlPath)
  }

  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  const beforeSrc = port ? `http://127.0.0.1:${port}/before/${encodedPath}` : undefined
  const afterSrc = port ? `http://127.0.0.1:${port}/after/${encodedPath}` : undefined

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60">
      <div className="w-[94vw] h-[88vh] flex flex-col bg-bg-secondary border border-border-color rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border-color shrink-0">
          <span className="text-sm font-medium text-fg-primary shrink-0">{t('record.livePreview')}</span>

          <button
            onClick={goHome}
            title={htmlPath}
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary transition-colors shrink-0"
          >
            <Home size={12} />
          </button>

          <form
            className="flex-1 flex items-center gap-1.5 min-w-0"
            onSubmit={e => { e.preventDefault(); navigate(inputValue) }}
          >
            <input
              value={inputValue}
              onChange={e => setInputValue(e.target.value)}
              spellCheck={false}
              className="flex-1 min-w-0 bg-input-bg border border-border-color rounded px-2 py-1 text-[11px] font-mono text-fg-primary focus:border-accent-blue outline-none"
              placeholder={t('record.pageAddressPlaceholder')}
            />
            <button
              type="submit"
              className="shrink-0 flex items-center justify-center w-6 h-6 rounded bg-accent-blue text-white hover:bg-accent-blue-hover transition-colors"
            >
              <ArrowRight size={12} />
            </button>
          </form>

          <button onClick={onClose} className="text-fg-secondary hover:text-fg-primary transition-colors shrink-0">
            <X size={17} />
          </button>
        </div>

        {error ? (
          <div className="flex-1 flex items-center justify-center text-sm text-error">{error}</div>
        ) : (
          <div className="flex-1 grid grid-cols-2 gap-3 p-3 min-h-0">
            <div className="flex flex-col gap-1.5 min-h-0">
              <span className="text-[11px] font-medium uppercase tracking-wide text-error shrink-0">{t('record.before')}</span>
              <div className="flex-1 relative rounded border border-border-color overflow-hidden bg-white">
                {!port && <div className="absolute inset-0 flex items-center justify-center bg-bg-tertiary"><Loader2 size={18} className="animate-spin text-fg-muted" /></div>}
                {beforeSrc && (
                  <iframe
                    ref={beforeRef}
                    key={`before-${path}`}
                    src={beforeSrc}
                    sandbox="allow-scripts allow-forms"
                    className="w-full h-full"
                    title={`${t('record.before')}: ${path}`}
                  />
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5 min-h-0">
              <span className="text-[11px] font-medium uppercase tracking-wide text-success shrink-0">{t('record.after')}</span>
              <div className="flex-1 relative rounded border border-border-color overflow-hidden bg-white">
                {!port && <div className="absolute inset-0 flex items-center justify-center bg-bg-tertiary"><Loader2 size={18} className="animate-spin text-fg-muted" /></div>}
                {afterSrc && (
                  <iframe
                    ref={afterRef}
                    key={`after-${path}`}
                    src={afterSrc}
                    sandbox="allow-scripts allow-forms"
                    className="w-full h-full"
                    title={`${t('record.after')}: ${path}`}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
