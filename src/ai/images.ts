import type { ChatImage } from '@/types'

/** Bigger ones are shrunk by the providers anyway, and cost more on the way. */
const MAX_SIDE = 1568
const MAX_BYTES = 1_500_000
const KNOWN = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

export const MAX_IMAGES = 8
export const imageUrl = ({ mime, data }: ChatImage) => `data:${mime};base64,${data}`

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Prepares an image to be sent. Null if it can't be opened as one. */
export async function readImage(file: Blob): Promise<ChatImage | null> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) return null
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  if (scale === 1 && file.size <= MAX_BYTES && KNOWN.includes(file.type)) {
    bitmap.close()
    return { mime: file.type, data: await toBase64(file) }
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  // JPEG has no transparency: it would turn black.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.9))
  return blob && { mime: 'image/jpeg', data: await toBase64(blob) }
}
