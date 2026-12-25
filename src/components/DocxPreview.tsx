import { useEffect, useState } from 'react'
import mammoth from 'mammoth'
import { base64ToBytes } from '@/utils/base64'
import { useT } from '@/i18n/useT'

/** Links in the document come from whoever wrote it: only plain web, mail and in-page ones are kept. */
function removeUnsafeLinks(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const a of doc.querySelectorAll('[href]')) {
    if (!/^(https?:|mailto:|#)/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href')
  }
  return doc.body.innerHTML
}

export default function DocxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const [html, setHtml] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setError('')
    mammoth.convertToHtml({ arrayBuffer: base64ToBytes(base64).buffer as ArrayBuffer })
      .then(result => { if (!cancelled) setHtml(removeUnsafeLinks(result.value)) })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [base64])

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>

  return (
    <div className="h-full overflow-auto bg-white">
      <div
        className="max-w-3xl mx-auto p-10 text-[15px] leading-relaxed"
        style={{ color: '#1a1a1a' }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}
