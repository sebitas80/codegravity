import { renderAsync } from 'docx-preview'
import { base64ToBytes } from '@/utils/base64'
import { removeUnsafeLinks, useDocument } from '@/office/shadow'
import { useT } from '@/i18n/useT'

const LOOK = `
  .docx-wrapper { background: none; padding: 16px 0; }
  .docx-wrapper > section.docx { margin-bottom: 16px; box-shadow: 0 1px 6px rgb(0 0 0 / .4); }
  .unreadable { display: inline-block; box-sizing: border-box; border: 1px dashed #aaa; background: #f4f4f4; }
`

/** The pages with their own margins, fonts, tables, pictures, headers and footers. */
export default function DocxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const { host, error } = useDocument(async (root, signal) => {
    const styles = document.createElement('div')
    const pages = document.createElement('div')
    // Drawn out of the page first, so that nothing a document asks for is loaded before the cleaning.
    await renderAsync(base64ToBytes(base64), pages, styles, {
      ignoreLastRenderedPageBreak: false,
      renderAltChunks: false,
      useBase64URL: true
    })
    if (signal.aborted) return
    removeUnsafeLinks(pages)
    for (const style of styles.querySelectorAll('style')) {
      style.textContent = (style.textContent ?? '').replace(/@import[^;]*;?/gi, '').replace(/url\(\s*["']?(?!data:|["']?data:)[^)]*\)/gi, 'none')
    }
    const look = document.createElement('style')
    look.textContent = LOOK
    // Old Windows drawings (EMF, WMF) are nothing a browser can show: an empty box keeps their place.
    for (const img of pages.querySelectorAll('img')) {
      img.decode().catch(() => {
        const box = document.createElement('span')
        box.style.cssText = img.style.cssText
        box.className = 'unreadable'
        img.replaceWith(box)
      })
    }
    root.append(styles, look, pages)

    // A page wider than the panel is shrunk to fit it.
    const widest = Math.max(1, ...[...pages.querySelectorAll('section')].map(s => s.offsetWidth))
    const fit = () => { pages.style.setProperty('zoom', String(Math.min(1, root.clientWidth / widest))) }
    const watch = new ResizeObserver(fit)
    watch.observe(host.current!)
    fit()
    return () => watch.disconnect()
  }, base64)

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
  return (
    <div className="h-full overflow-auto bg-bg-primary px-4">
      <div ref={host} data-preview="docx" />
    </div>
  )
}
