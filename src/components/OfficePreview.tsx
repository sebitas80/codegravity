import { useEffect, useRef, useState, type ReactNode } from 'react'
import { math } from '@silurus/ooxml/math'
import { chartEx } from '@silurus/ooxml/chart-ex'
import { threeD } from '@silurus/ooxml/three-d'
import { tiff } from '@silurus/ooxml/tiff'
import { base64ToBytes } from '@/utils/base64'

const DESK = { background: 'transparent', gap: 16, enableTextSelection: true, pageShadow: '0 1px 6px rgb(0 0 0 / .4)' } as const

async function open(ext: string, el: HTMLElement) {
  // In a worker, a document that takes long to lay out doesn't stop the app.
  const extras = { math, chartEx, threeD, tiff, mode: typeof OffscreenCanvas === 'undefined' ? 'main' : 'worker' } as const
  if (/^(xls|ods)/.test(ext)) {
    const { XlsxViewer } = await import('@silurus/ooxml/xlsx')
    return new XlsxViewer(el, {
      ...extras,
      ...(ext === 'xls' && { legacyXls: (await import('@silurus/ooxml-legacy-office/xls')).legacyXls }),
      ...(ext === 'ods' && { ods: (await import('@silurus/ooxml-opendocument/ods')).ods })
    })
  }
  if (/^(ppt|odp)/.test(ext)) {
    const { PptxScrollViewer } = await import('@silurus/ooxml/pptx')
    return new PptxScrollViewer(el, {
      ...extras, ...DESK,
      ...(ext === 'ppt' && { legacyPpt: (await import('@silurus/ooxml-legacy-office/ppt')).legacyPpt }),
      ...(ext === 'odp' && { odp: (await import('@silurus/ooxml-opendocument/odp')).odp })
    })
  }
  const { DocxScrollViewer } = await import('@silurus/ooxml/docx')
  return new DocxScrollViewer(el, {
    ...extras, ...DESK,
    ...(/^(doc|dot)$/.test(ext) && { legacyDoc: (await import('@silurus/ooxml-legacy-office/doc')).legacyDoc }),
    ...(ext === 'odt' && { odt: (await import('@silurus/ooxml-opendocument/odt')).odt })
  })
}

/** Word, Excel, OpenDocument and PowerPoint 97 files, drawn on a canvas. `fallback` shows the ones it doesn't understand. */
export default function OfficePreview({ base64, ext, fallback }: { base64: string; ext: string; fallback: (error: string) => ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string>()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let gone = false
    setReady(false)
    let viewer: Awaited<ReturnType<typeof open>> | undefined
    // Its own element each time: a viewer that is closing must not empty the next one's.
    const el = document.createElement('div')
    el.style.cssText = 'height: 100%; width: 100%'
    host.current?.replaceChildren(el)
    void (async () => {
      try {
        viewer = await open(ext, el)
        if (!gone) await viewer.load(base64ToBytes(base64).buffer as ArrayBuffer)
        if (!gone) setReady(true)
      } catch (err) {
        if (!gone) setError(err instanceof Error ? err.message : String(err))
      } finally { if (gone) viewer?.destroy() }
    })()
    return () => { gone = true; viewer?.destroy() }
  }, [base64, ext])

  if (error !== undefined) return <>{fallback(error)}</>
  return (
    <div className="h-full relative">
      <div ref={host} data-preview={ext} data-ready={ready || undefined} className={`h-full overflow-hidden ${/^(xls|ods)/.test(ext) ? 'bg-white' : 'bg-bg-primary'}`} />
      {!ready && <div className="absolute left-1/2 top-1/2 w-5 h-5 border border-fg-muted border-t-accent-blue rounded-full animate-spin" />}
    </div>
  )
}
