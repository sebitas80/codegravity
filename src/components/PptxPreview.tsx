import { useEffect, useState } from 'react'
import JSZip from 'jszip'
import { base64ToBytes } from '@/utils/base64'
import { useT } from '@/i18n/useT'

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function extractSlideText(xml: string): string[] {
  return [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(m => decodeXmlEntities(m[1]))
}

/**
 * .pptx is a zip of slide XML files — there's no lightweight library that renders real slide
 * layouts/images, so this pulls just the text runs out of each slide and shows them as cards.
 * Good enough to read the content; not a visual reproduction of the deck.
 */
export default function PptxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const [slides, setSlides] = useState<string[][]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setError('')

    async function load() {
      try {
        const zip = await JSZip.loadAsync(base64ToBytes(base64))
        const slideFiles = Object.keys(zip.files)
          .filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p))
          .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))

        const texts: string[][] = []
        for (const f of slideFiles) {
          const xml = await zip.files[f].async('text')
          texts.push(extractSlideText(xml))
        }
        if (!cancelled) setSlides(texts)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    }

    void load()
    return () => { cancelled = true }
  }, [base64])

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>

  return (
    <div className="h-full overflow-auto bg-bg-primary p-4 space-y-4">
      <p className="text-[11px] text-fg-muted text-center">{t('editor.pptxTextOnly')}</p>
      {slides.map((lines, i) => (
        <div
          key={i}
          className="bg-bg-secondary border border-border-color rounded-lg p-4 max-w-2xl mx-auto aspect-video flex flex-col justify-center overflow-auto"
        >
          <p className="text-[10px] text-fg-muted mb-2">{t('editor.slide')} {i + 1}</p>
          {lines.length === 0
            ? <p className="text-xs text-fg-muted italic">—</p>
            : lines.map((line, li) => <p key={li} className="text-sm text-fg-primary mb-1">{line}</p>)}
        </div>
      ))}
    </div>
  )
}
