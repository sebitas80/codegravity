import type { editor } from 'monaco-editor'
import { useEditorStore, type EditorPane } from '@/stores/editorStore'

const editors: Partial<Record<EditorPane, editor.IStandaloneCodeEditor>> = {}

/** Makes a pane's editor reachable from the menus. Returns the function that removes it again. */
export function registerEditor(pane: EditorPane, ed: editor.IStandaloneCodeEditor): () => void {
  editors[pane] = ed
  return () => { if (editors[pane] === ed) delete editors[pane] }
}

/** Run a Monaco action (id like "actions.find") on the active pane's editor. */
export function editorAction(id: string) {
  const ed = editors[useEditorStore.getState().activePane]
  if (!ed) return
  try {
    ed.focus()
    void ed.getAction(id)?.run()
  } catch { /* editor disposed */ }
}

/** Trigger a built-in Monaco handler (e.g. "undo", "redo", "selectAll"). */
export function editorTrigger(handlerId: string) {
  const ed = editors[useEditorStore.getState().activePane]
  if (!ed) return
  try {
    ed.focus()
    ed.trigger('menu', handlerId, null)
  } catch { /* editor disposed */ }
}
