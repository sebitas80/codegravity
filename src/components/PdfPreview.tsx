import { useEffect, useRef, useState } from 'react'
// The "legacy" build carries polyfills: the regular one needs a very recent WebView2, which not every computer has yet.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?url'
import { base64ToBytes } from '@/utils/base64'
import { useT } from '@/i18n/useT'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export default function PdfPreview({ base64 }: { base64: string }) {
  const t = useT()
  const containerRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    const loading = pdfjsLib.getDocument({ data: base64ToBytes(base64) })

    async function render() {
      setError('')
      try {
        const doc = await loading.promise
        const container = containerRef.current
        if (!container || cancelled) return
        container.innerHTML = ''

        for (let i = 1; i <= doc.numPages; i++) {
          if (cancelled) return
          const page = await doc.getPage(i)
          const viewport = page.getViewport({ scale: 1.4 })
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width
          canvas.height = viewport.height
          canvas.className = 'shadow-lg mb-4 max-w-full'
          container.appendChild(canvas)
          const ctx = canvas.getContext('2d')
          if (!ctx) continue
          await page.render({ canvas, canvasContext: ctx, viewport }).promise
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    }

    void render()
    return () => {
      cancelled = true
      void loading.destroy() // frees the worker's copy of the document
    }
  }, [base64])

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>

  return (
    <div className="h-full overflow-auto p-6 flex flex-col items-center bg-[#525659]">
      <div ref={containerRef} className="flex flex-col items-center" />
    </div>
  )
}
