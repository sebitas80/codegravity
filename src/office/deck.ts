import JSZip from 'jszip'
import { RECOMMENDED_ZIP_LIMITS, buildPresentation, parseZip } from '@aiden0z/pptx-renderer'
import { base64ToBytes } from '@/utils/base64'
import { METAFILE, metafileToDataUrl } from './metafile'

/** Opens a presentation, adding what the library leaves out: old Windows drawings, and pictures inside SmartArt. */
export async function openDeck(bytes: Uint8Array) {
  const files = await parseZip(bytes.slice().buffer as ArrayBuffer, RECOMMENDED_ZIP_LIMITS)

  if (files.diagramDrawings.size > 0) {
    // A SmartArt drawing has its own list of pictures, but the library looks for them in the slide's.
    const zip = await JSZip.loadAsync(bytes)
    let added = ''
    for (const [path, xml] of files.diagramDrawings) {
      const list = await zip.file(path.replace(/([^/]+)$/, '_rels/$1.rels'))?.async('string')
      if (!list) continue
      const prefix = `d${added.length}_`
      files.diagramDrawings.set(path, xml.replace(/(r:(?:embed|link|id|pict)=")/g, `$1${prefix}`))
      added += (list.match(/<Relationship\s[^>]*>/g) ?? []).map(r => r.replace(/\sId="/, ` Id="${prefix}`)).join('')
    }
    if (added) {
      for (const [path, rels] of files.slideRels) {
        if (/diagrams\/drawing/.test(rels)) files.slideRels.set(path, rels.replace('</Relationships>', `${added}</Relationships>`))
      }
    }
  }

  const drawings = [...files.media.keys()].filter(path => METAFILE.test(path))
  if (drawings.length > 0) {
    const done = new Set<string>()
    for (const path of drawings) {
      const url = await metafileToDataUrl(files.media.get(path)!)
      if (!url) continue
      files.media.set(`${path}.png`, base64ToBytes(url.slice(url.indexOf(',') + 1)))
      done.add(path.split('/').pop()!)
    }
    const point = (rels: string) => rels.replace(/(Target="[^"]*\/)([^"/]+)"/g, (all, dir, name) => done.has(name) ? `${dir}${name}.png"` : all)
    for (const map of [files.slideRels, files.slideLayoutRels, files.slideMasterRels, files.chartRels]) {
      map?.forEach((rels, path) => map.set(path, point(rels)))
    }
  }
  return buildPresentation(files)
}
