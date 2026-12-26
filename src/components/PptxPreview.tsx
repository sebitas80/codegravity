import { lazy, Suspense, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { renderSlide, type PresentationData, type SlideHandle } from '@aiden0z/pptx-renderer'
import { base64ToBytes } from '@/utils/base64'
import { openDeck } from '@/office/deck'
import { useDocument } from '@/office/shadow'
import { useT } from '@/i18n/useT'

const SlideShow = lazy(() => import('./SlideShow'))

/** The slides as designed, one below the other. Only the ones near the view are kept drawn. */
export default function PptxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const [open, setOpen] = useState<PresentationData>()
  const [showFrom, setShowFrom] = useState<number>()
  const scroller = useRef<HTMLDivElement>(null)
  // The library has a list of its own, but it starts over with every change of width and can be left blank.
  const { host, error } = useDocument(async (root, signal) => {
    const deck = await openDeck(base64ToBytes(base64))
    if (signal.aborted) return
    if (deck.slides.length === 0) throw new Error('0')
    setOpen(deck)
    const media = new Map<string, string>()
    const drawn = new Map<number, SlideHandle>()

    const pages = deck.slides.map((_, i) => {
      const page = document.createElement('div')
      page.dataset.slide = String(i + 1)
      page.setAttribute('role', 'group')
      page.setAttribute('aria-label', `${t('editor.slide')} ${i + 1}`)
      page.style.cssText = `position: relative; overflow: hidden; background: #fff; margin-bottom: 16px; box-shadow: 0 1px 6px rgb(0 0 0 / .4); aspect-ratio: ${deck.width} / ${deck.height}`
      root.append(page)
      return page
    })
    const fit = () => {
      const scale = `scale(${root.clientWidth / deck.width})`
      for (const { element } of drawn.values()) element.style.transform = scale
    }
    const draw = (i: number) => {
      if (drawn.has(i)) return
      const slide = renderSlide(deck, deck.slides[i], {
        externalMedia: 'block', pdfjs: false, mediaUrlCache: media,
        onNavigate: ({ slideIndex, url }) => {
          if (slideIndex !== undefined) pages[slideIndex]?.scrollIntoView()
          else if (url && /^(https?|mailto):/i.test(url)) window.open(url)
        }
      })
      slide.element.style.transformOrigin = '0 0'
      drawn.set(i, slide)
      pages[i].replaceChildren(slide.element)
      fit()
    }
    for (let i = 0; i < Math.min(2, pages.length); i++) draw(i)

    const near = new IntersectionObserver(list => {
      for (const { target, isIntersecting } of list) {
        const i = pages.indexOf(target as HTMLDivElement)
        if (isIntersecting) draw(i)
        else { drawn.get(i)?.dispose(); drawn.delete(i); pages[i].replaceChildren() }
      }
    }, { root: host.current!.parentElement, rootMargin: '1500px 0px' })
    pages.forEach(p => near.observe(p))
    const width = new ResizeObserver(fit)
    width.observe(host.current!)

    return () => {
      near.disconnect(); width.disconnect()
      drawn.forEach(s => s.dispose())
      media.forEach(url => { if (url.startsWith('blob:')) URL.revokeObjectURL(url) })
    }
  }, base64)

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
  // The show starts on the slide being looked at.
  const play = () => {
    const top = scroller.current!.getBoundingClientRect().top
    const pages = [...host.current!.shadowRoot!.querySelectorAll('[data-slide]')]
    setShowFrom(Math.max(0, pages.findIndex(p => p.getBoundingClientRect().bottom > top + 80)))
  }
  return (
    <div className="h-full relative">
      <div ref={scroller} className="h-full overflow-auto bg-bg-primary p-4">
        <div ref={host} data-preview="pptx" className="max-w-5xl mx-auto" />
      </div>
      {open && (
        <button
          onClick={play}
          className="absolute bottom-4 right-6 flex items-center gap-2 px-3 py-1.5 rounded bg-accent-blue text-white text-xs shadow-lg hover:bg-accent-blue-hover"
        >
          <Play size={13} /> {t('editor.present')}
        </button>
      )}
      {open && showFrom !== undefined && (
        <Suspense fallback={null}><SlideShow deck={open} base64={base64} from={showFrom} onClose={() => setShowFrom(undefined)} /></Suspense>
      )}
    </div>
  )
}
