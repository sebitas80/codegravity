import * as monaco from 'monaco-editor'
import { useEditorStore } from '@/stores/editorStore'
import { tellAll } from './host'
import { setContext } from './when'

/** What extensions get to know about the code editor itself: the selection and the problems. */

const SEVERITY = [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning, monaco.MarkerSeverity.Info, monaco.MarkerSeverity.Hint]
const pathOf = (uri: monaco.Uri) => useEditorStore.getState().openFiles.find(f => monaco.Uri.file(f.path).toString() === uri.toString())?.path

export function startEditorBridge() {
  monaco.editor.onDidCreateEditor(created => {
    const editor = created as monaco.editor.IStandaloneCodeEditor
    let timer: ReturnType<typeof setTimeout> | undefined
    editor.onDidChangeCursorSelection?.(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const model = editor.getModel(), path = model && pathOf(model.uri)
        if (!path) return
        const selections = editor.getSelections() ?? []
        setContext({ editorHasSelection: selections.some(s => !s.isEmpty()) })
        tellAll('selection', {
          path, selections: selections.map(s => ({
            anchor: { line: s.selectionStartLineNumber - 1, character: s.selectionStartColumn - 1 }, active: { line: s.positionLineNumber - 1, character: s.positionColumn - 1 }
          }))
        })
      }, 150)
    })
  })
  monaco.editor.onDidChangeMarkers(() => {
    const items = monaco.editor.getModelMarkers({}).flatMap(m => {
      const path = pathOf(m.resource)
      return path ? [{
        path, message: m.message, source: m.source, code: typeof m.code === 'object' ? m.code.value : m.code, severity: SEVERITY.indexOf(m.severity),
        range: { start: { line: m.startLineNumber - 1, character: m.startColumn - 1 }, end: { line: m.endLineNumber - 1, character: m.endColumn - 1 } }
      }] : []
    })
    tellAll('diagnostics', { items })
  })
}

export function setProblems(owner: string, path: string, items: { range: any; message: string; severity: number; source?: string }[]) {
  const model = monaco.editor.getModel(monaco.Uri.file(path))
  if (!model) return
  monaco.editor.setModelMarkers(model, owner, items.map(i => ({
    message: i.message, source: i.source, severity: SEVERITY[i.severity] ?? monaco.MarkerSeverity.Info,
    startLineNumber: i.range.start.line + 1, startColumn: i.range.start.character + 1, endLineNumber: i.range.end.line + 1, endColumn: i.range.end.character + 1
  })))
}
