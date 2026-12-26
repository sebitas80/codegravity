import { useEditorStore } from '@/stores/editorStore'
import { customEditorsOf, openCustomEditor } from '@/extensions/host'
import { base64ToBytes } from './base64'
import { getFileKind } from './fileKind'

/**
 * Opens a file in the editor, choosing the right presentation:
 * - text  → Monaco editor (unless the bytes turn out to be binary)
 * - image/video/audio → media preview (base64 data URL)
 * - pdf/docx/xlsx/pptx → read-only document preview (raw base64, decoded by the preview itself)
 * - binary / unreadable → a "can't open" placeholder (no garbage, no crash)
 */
export async function openFileInEditor(path: string, name: string) {
  const openFile = useEditorStore.getState().openFile
  const { kind, mime } = getFileKind(name)

  // An extension's own editor for these files, if it's the one to open them.
  const [own] = customEditorsOf(name, true)
  if (own && await openCustomEditor(path, own.viewType).catch(() => false)) return

  if (kind === 'binary') {
    openFile({ path, name, content: '', isDirty: false, kind: 'binary' })
    return
  }

  if (kind === 'text') {
    const res = await window.codegravity.fsReadFile(path)
    if (!res.success) return
    if (res.isBinary) {
      openFile({ path, name, content: '', isDirty: false, kind: 'binary' })
    } else {
      openFile({ path, name, content: res.content, isDirty: false, kind: 'text' })
    }
    return
  }

  if (kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'pptx') {
    const res = await window.codegravity.fsReadFileBinary(path)
    if (res.success) {
      openFile({ path, name, content: res.base64, isDirty: false, kind })
    } else {
      openFile({ path, name, content: '', isDirty: false, kind: 'binary' })
    }
    return
  }

  // image / video / audio
  const res = await window.codegravity.fsReadFileBinary(path)
  if (!res.success) {
    openFile({ path, name, content: '', isDirty: false, kind: 'binary' })
  } else if (/\.(emf|wmf)$/i.test(name)) {
    const { metafileToDataUrl } = await import('@/office/metafile')
    const png = await metafileToDataUrl(base64ToBytes(res.base64))
    openFile({ path, name, content: png ?? '', isDirty: false, kind: png ? 'image' : 'binary' })
  } else {
    openFile({ path, name, content: `data:${mime};base64,${res.base64}`, isDirty: false, kind })
  }
}
