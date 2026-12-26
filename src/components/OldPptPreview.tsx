import { parse, renderSlideToSvg } from '@web-ppt/core'
import { base64ToBytes } from '@/utils/base64'
import { removeActive, useDocument } from '@/office/shadow'
import { useT } from '@/i18n/useT'

/** A second reader for the PowerPoint 97-2003 files the first one refuses. It can miss some texts, and says so. */
export default function OldPptPreview({ base64 }: { base64: string }) {
  const t = useT()
  const { host, error } = useDocument(async (root, signal) => {
    const deck = await parse(base64ToBytes(base64))
    if (signal.aborted) return
    const near = new IntersectionObserver(list => {
      for (const { target, isIntersecting } of list) {
        const page = target as HTMLElement
        if (!isIntersecting) { page.replaceChildren(); continue }
        const svg = new DOMParser().parseFromString(renderSlideToSvg(deck, deck.slides[Number(page.dataset.slide) - 1]), 'text/html')
        removeActive(svg.body)
        page.replaceChildren(...svg.body.childNodes)
        page.querySelector('svg')?.setAttribute('style', 'display: block; width: 100%; height: 100%')
      }
    }, { root: host.current!.parentElement, rootMargin: '1500px 0px' })
    deck.slides.forEach((_, i) => {
      const page = document.createElement('div')
      page.dataset.slide = String(i + 1)
      page.style.cssText = `overflow: hidden; background: #fff; margin-bottom: 16px; box-shadow: 0 1px 6px rgb(0 0 0 / .4); aspect-ratio: ${deck.width} / ${deck.height}`
      root.append(page)
      near.observe(page)
    })
    return () => near.disconnect()
  }, base64)

  // Its messages are in Chinese.
  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}</p>
  return (
    <div className="h-full overflow-auto bg-bg-primary p-4">
      <p className="max-w-5xl mx-auto mb-3 text-xs text-fg-muted">{t('editor.previewPartial')}</p>
      <div ref={host} data-preview="ppt" className="max-w-5xl mx-auto" />
    </div>
  )
}
