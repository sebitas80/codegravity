import { mountMsDoc, parseMsDoc, renderMsDoc, type MsDocAsset } from '@file-viewer/doc'
import { base64ToBytes } from '@/utils/base64'
import { metafileToDataUrl } from '@/office/metafile'
import { removeUnsafeLinks, useDocument } from '@/office/shadow'
import { useT } from '@/i18n/useT'

const LOOK = `
  .msdoc-root { max-width: 794px; margin: 16px auto; padding: 72px !important; box-shadow: 0 1px 6px rgb(0 0 0 / .4); }
  .msdoc-page-break { margin: 48px -72px; border-top: 16px solid var(--bg-primary); }
`

/** A second reader for the Word 97-2003 files the first one refuses. It leaves out headers and some drawings, and says so. */
export default function DocPreview({ base64 }: { base64: string }) {
  const t = useT()
  const { host, error } = useDocument(async (root, signal) => {
    const doc = parseMsDoc(base64ToBytes(base64).buffer as ArrayBuffer)
    // The old Windows drawings, which it would show as a link.
    for (const asset of doc.assets as Partial<MsDocAsset & { displayable: boolean; mime: string }>[]) {
      if (asset.displayable !== false || !/^image\/(x-)?[ew]mf$/.test(asset.mime ?? '') || !asset.dataUrl) continue
      const png = await metafileToDataUrl(base64ToBytes(asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1)))
      if (png) Object.assign(asset, { dataUrl: png, sourceUrl: undefined, mime: 'image/png', displayable: true })
    }
    if (signal.aborted) return
    const pages = document.createElement('div')
    mountMsDoc(pages, renderMsDoc(doc, { externalResourcePolicy: 'block', externalLinkPolicy: 'allow' }))
    removeUnsafeLinks(pages)
    const look = document.createElement('style')
    look.textContent = LOOK
    root.append(pages, look)
  }, base64)

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
  return (
    <div className="h-full overflow-auto bg-bg-primary px-4">
      <p className="max-w-[794px] mx-auto mt-4 text-xs text-fg-muted">{t('editor.previewPartial')}</p>
      <div ref={host} data-preview="doc" />
    </div>
  )
}
