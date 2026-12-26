import { convertMetafileToDataUrl } from 'emf-converter'

export const METAFILE = /\.(emf|wmf)$/i

/**
 * Many WMF are only a wrapping for one picture, often with a size that means nothing by itself (1 x 1).
 * The picture is taken out as a BMP, at its own size.
 */
function pictureInside(bytes: Uint8Array): Blob | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = bytes.length > 22 && view.getUint32(0, true) === 0x9AC6CDD7 ? 22 : 0
  if (bytes.length < at + 18 || view.getUint16(at + 2, true) !== 9) return
  let dib: Uint8Array | undefined
  for (at += 18; at + 6 <= bytes.length;) {
    const size = view.getUint32(at, true) * 2, kind = view.getUint16(at + 4, true)
    if (size < 6) break
    // These records paint something: one picture and nothing else is what's looked for.
    if ([0x0f43, 0x0b41].includes(kind)) {
      if (dib) return
      dib = bytes.subarray(at + (kind === 0x0f43 ? 28 : 26), at + size)
    } else if ([0x0213, 0x0324, 0x0325, 0x0538, 0x041b, 0x0418, 0x061c, 0x0817, 0x0830, 0x081a, 0x0a32, 0x0521, 0x061d, 0x0922, 0x0940, 0x0d33, 0x0419, 0x0548, 0x0228, 0x012a, 0x012b].includes(kind)) return
    at += size
  }
  if (!dib || dib.length < 40) return
  const info = new DataView(dib.buffer, dib.byteOffset, dib.byteLength)
  const head = info.getUint32(0, true)
  if (head < 40 || head > 124) return
  const bits = info.getUint16(14, true), masks = head === 40 && info.getUint32(16, true) === 3 ? 12 : 0
  const colors = info.getUint32(32, true) || (bits <= 8 ? 1 << bits : 0)
  const file = new DataView(new ArrayBuffer(14))
  file.setUint16(0, 0x424d)
  file.setUint32(2, 14 + dib.length, true)
  file.setUint32(10, 14 + head + masks + colors * 4, true)
  return new Blob([file.buffer, dib.slice()], { type: 'image/bmp' })
}

/** Old Windows drawings (EMF, WMF) are nothing a browser can show: this makes a PNG of one, or null if it can't be read. */
export async function metafileToDataUrl(bytes: Uint8Array): Promise<string | null> {
  const inside = pictureInside(bytes)
  const bitmap = inside && await createImageBitmap(inside).catch(() => undefined)
  if (bitmap) {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width; canvas.height = bitmap.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
    bitmap.close()
    return canvas.toDataURL('image/png')
  }
  return convertMetafileToDataUrl(bytes, { dpiScale: 2 }).catch(() => null)
}
