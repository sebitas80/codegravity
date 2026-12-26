import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { renderSlide, type PresentationData, type SlideHandle } from '@aiden0z/pptx-renderer'
import { parse, type AnimStep } from '@web-ppt/core'
import { PresentationState, groupSteps, playGroup, playTransitionControlled, settledDeclaration } from '@web-ppt/viewer-core'
import { base64ToBytes } from '@/utils/base64'
import { useT } from '@/i18n/useT'

/** A paragraph that comes in by itself is one more element to move, with a number of its own. */
const lineId = (element: number, line: number) => 1e9 + element * 1000 + line
const byLine = (steps: AnimStep[] | undefined) => steps?.flatMap(step => {
  const { paragraphRange: range, ...rest } = step
  if (!range) return [step]
  return Array.from({ length: range.end - range.start + 1 }, (_, i): AnimStep =>
    ({ ...rest, target: lineId(step.target, range.start + i), ...(i > 0 && { trigger: 'withPrev', delayMs: 0 }) }))
})

/** The presentation on the whole screen, with its transitions and animations. */
export default function SlideShow({ deck, base64, from, onClose }: { deck: PresentationData; base64: string; from: number; onClose: () => void }) {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const el = host.current!
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const stage = document.createElement('div')
    stage.style.cssText = `all: initial; position: absolute; left: 50%; top: 50%; width: ${deck.width}px; height: ${deck.height}px; overflow: hidden; background: #000`
    shadow.replaceChildren(stage)
    const fit = () => { stage.style.transform = `translate(-50%, -50%) scale(${Math.min(innerWidth / deck.width, innerHeight / deck.height)})` }
    fit()
    addEventListener('resize', fit)

    const media = new Map<string, string>()
    let gone = false
    let slide: { handle: SlideHandle; layer: HTMLElement } | undefined
    let playing: { cancel(): void } | undefined
    let state: PresentationState | undefined
    let stopWaiting = () => {}
    let followed = false

    const draw = (index: number) => {
      const data = deck.slides[index]
      const handle = renderSlide(deck, data, { externalMedia: 'block', pdfjs: false, mediaUrlCache: media, onNavigate: ({ slideIndex }) => { if (slideIndex !== undefined) { followed = true; state?.goTo(slideIndex) } } })
      const layer = document.createElement('div')
      layer.style.cssText = 'position: absolute; inset: 0'
      layer.append(handle.element)
      // The player finds what to move by these marks. The slide's own elements come after the ones of its design.
      const nodes = data.nodes.filter(n => !n.hidden)
      const drawn = [...handle.element.children].slice(-nodes.length)
      nodes.forEach((n, i) => {
        const node = drawn[i] as HTMLElement | undefined
        if (!node) return
        node.dataset.el = n.id
        const count = 'textBody' in n && n.textBody ? n.textBody.paragraphs.length : 0
        const lines = count > 0 ? [...node.querySelectorAll('div')].find(d => d.children.length === count && !d.dataset.el) : undefined
        if (lines) [...lines.children].forEach((p, k) => { (p as HTMLElement).dataset.el = String(lineId(Number(n.id), k)) })
      })
      // It measures the slide by its first svg.
      const size = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      size.setAttribute('style', 'position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none')
      layer.prepend(size)
      return { handle, layer }
    }
    const hide = (except: readonly AnimStep[] = []) => {
      const leaving = new Set(except.filter(s => s.kind === 'exit').map(s => s.target))
      slide?.layer.querySelectorAll<HTMLElement>('[data-el]').forEach(node => {
        const id = Number(node.dataset.el)
        node.style.visibility = state!.hiddenElementIds.has(id) && !leaving.has(id) ? 'hidden' : ''
      })
    }
    const settle = () => {
      for (const step of state!.completedSteps) {
        const css = settledDeclaration(step)
        if (css) Object.assign(slide!.layer.querySelector<HTMLElement>(`[data-el="${step.target}"]`)?.style ?? {}, css)
      }
    }
    const show = (entering: boolean, transition?: Parameters<typeof playTransitionControlled>[2]) => {
      playing?.cancel(); stopWaiting()
      const before = slide
      slide = draw(state!.index)
      stage.append(slide.layer)
      el.dataset.slide = String(state!.index + 1)
      hide()
      settle()
      const now = slide
      const done = () => {
        before?.handle.dispose(); before?.layer.remove()
        if (gone || slide !== now) return
        stopWaiting = state!.scheduleAutoAdvance()
        // Animations that don't wait for a click start by themselves.
        if (entering && groupSteps(state!.slide.animations)[0]?.[0].trigger !== 'click' && state!.hasPendingAnimation && state!.animationDone === 0) state!.playNextAnimation()
      }
      if (!before || !transition) { done(); return }
      const handle = playTransitionControlled(before.layer, slide.layer, transition)
      playing = handle
      void handle.finished.then(done, done)
    }

    parse(base64ToBytes(base64)).catch(() => null).then(steps => {
      if (gone) return
      // The two readers must agree on the slides. If they don't, it plays without effects.
      const known = steps?.slides.length === deck.slides.length ? { ...steps, slides: steps.slides.map(x => ({ ...x, animations: byLine(x.animations) })) }
        : { width: deck.width, height: deck.height, slides: deck.slides.map(s => ({ background: null, elements: [], hidden: s.hidden })) } as unknown as NonNullable<typeof steps>
      state = new PresentationState(known, { index: from, skipHidden: true, animate: true, autoAdvance: true })
      state.subscribe(change => {
        if (change.type === 'slide') show(true, change.transition)
        else if (change.type === 'animation') {
          if (!change.group) { show(false); return }
          playing?.cancel()
          hide(change.group)
          const group = playGroup(slide!.layer, change.group)
          playing = group
          // Once it ends, the elements stay as they were left, without the animation holding them.
          void group.finished.catch(() => {}).then(() => {
            if (playing !== group) return
            group.animations.forEach(a => a.cancel())
            hide(); settle()
          })
        }
      })
      show(true)
    })

    const keys = (e: KeyboardEvent) => {
      const at = state && (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key) ? 'next' : ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key) ? 'prev' : '')
      if (e.key === 'Escape') close.current()
      else if (at) state![at]()
      e.preventDefault(); e.stopPropagation()
    }
    const click = () => { if (!followed) state?.next(); followed = false }
    addEventListener('keydown', keys, true)
    el.addEventListener('click', click)
    // Not every system lets a page fill the screen: then it fills the window.
    void el.requestFullscreen?.().catch(() => {})
    const left = () => { if (!document.fullscreenElement) close.current() }
    document.addEventListener('fullscreenchange', left)

    return () => {
      gone = true
      removeEventListener('resize', fit); removeEventListener('keydown', keys, true)
      el.removeEventListener('click', click)
      document.removeEventListener('fullscreenchange', left)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
      playing?.cancel(); stopWaiting(); state?.destroy(); slide?.handle.dispose()
      media.forEach(url => { if (url.startsWith('blob:')) URL.revokeObjectURL(url) })
    }
  }, [deck, base64, from])

  return createPortal(<div ref={host} data-slideshow role="dialog" aria-label={t('editor.present')} className="fixed inset-0 z-[10002] bg-black cursor-none" />, document.body)
}
