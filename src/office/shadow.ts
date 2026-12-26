import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * A document is drawn inside a shadow root: its styles can't reach the app, nor the app's reset
 * (which takes the bullets off lists and shrinks images) the document.
 */
export function useDocument(draw: (root: HTMLElement, signal: AbortSignal) => Promise<(() => void) | void>, base64: string) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const el = host.current
    if (!el) return
    const stop = new AbortController()
    let clean: (() => void) | void
    setError('')
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const root = document.createElement('div')
    root.style.cssText = 'all: initial; display: block; color: #000; font: 16px Calibri, Carlito, Arial, sans-serif'
    shadow.replaceChildren(root)
    draw(root, stop.signal)
      .then(done => { if (stop.signal.aborted) done?.(); else clean = done })
      .catch(err => { if (!stop.signal.aborted) setError(err instanceof Error ? err.message : String(err)) })
    return () => { stop.abort(); clean?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base64])

  return { host: host as RefObject<HTMLDivElement>, error }
}

/** Whoever wrote the document chose its links: only plain web, mail and in-page ones are kept. */
export function removeUnsafeLinks(root: ParentNode) {
  for (const a of root.querySelectorAll('[href]')) {
    const href = a.getAttribute('href') ?? ''
    if (!/^(https?:|mailto:|#)/i.test(href)) a.removeAttribute('href')
  }
}
