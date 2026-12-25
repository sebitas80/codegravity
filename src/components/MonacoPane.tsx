import { useState, useEffect, useRef } from 'react'
import MonacoEditor from '@monaco-editor/react'
import { editor as monacoEditor, Uri } from 'monaco-editor'
import '@/monaco-setup'
import { useEditorStore, type OpenFile, type EditorPane as PaneId } from '@/stores/editorStore'
import { useMonacoTheme } from '@/extensions/useMonacoTheme'
import { startSnippets } from '@/extensions/snippets'
import { startLanguageServers } from '@/lsp/client'
import { startDebugger } from '@/extensions/debug'
import { startEditorBridge } from '@/extensions/editorBridge'
import { startGrammars } from '@/extensions/grammars'
import { useLanguageStore } from '@/extensions/languageIds'
import { getMonacoLanguage } from '@/lib/monacoLanguage'
import { registerEditor } from '@/lib/monacoRef'

/** Each file has its own Monaco model, so undo history, selection and scroll position belong to the file and not to the pane. */
function modelUri(path: string): string {
  return Uri.file(path).toString()
}

/** Closed files must not keep their model: reopening one would bring back its old undo history (and leak memory). */
let openPaths = ''
useEditorStore.subscribe(state => {
  const paths = state.openFiles.map(f => f.path).join('\n')
  if (paths === openPaths) return
  openPaths = paths
  const open = new Set(state.openFiles.map(f => modelUri(f.path)))
  // Once React has unmounted the closed file's editor.
  setTimeout(() => {
    if (paths !== openPaths) return
    for (const model of monacoEditor.getModels()) {
      if (model.uri.scheme === 'file' && !open.has(model.uri.toString())) model.dispose()
    }
  })
})

startGrammars()
startSnippets()
startLanguageServers()
startEditorBridge()
startDebugger()

export default function MonacoPane({ file, pane }: { file: OpenFile; pane: PaneId }) {
  const setFileContent   = useEditorStore(s => s.setFileContent)
  const pendingReveal    = useEditorStore(s => s.pendingReveal)
  const setPendingReveal = useEditorStore(s => s.setPendingReveal)
  const setActivePane    = useEditorStore(s => s.setActivePane)
  const theme = useMonacoTheme()
  useLanguageStore(s => s.version)

  const editorRef = useRef<monacoEditor.IStandaloneCodeEditor | null>(null)
  const [ready, setReady] = useState(false)

  // Unregisters itself when this pane unmounts (e.g. switching to a media file), so menu
  // actions never target a disposed editor.
  useEffect(() => ready && editorRef.current ? registerEditor(pane, editorRef.current) : undefined, [ready, pane])

  // Reveal + select a search match when the user clicks a Search result.
  // NOTE: clear pendingReveal INSIDE the timeout (not before it), otherwise the
  // re-render from clearing would run this effect's cleanup and cancel the timeout.
  useEffect(() => {
    const ed = editorRef.current
    if (!ready || !ed || !pendingReveal || pendingReveal.path !== file.path) return
    const { line, column, length } = pendingReveal
    const range = {
      startLineNumber: line, startColumn: column + 1,
      endLineNumber: line, endColumn: column + 1 + length
    }
    const id = setTimeout(() => {
      try {
        ed.setSelection(range)
        ed.revealRangeInCenterIfOutsideViewport(range)
        ed.focus()
      } catch { /* editor disposed */ }
      setPendingReveal(null)
    }, 90)
    return () => clearTimeout(id)
  }, [ready, pendingReveal, file.path, setPendingReveal])

  return (
    <MonacoEditor
      height="100%"
      path={modelUri(file.path)}
      keepCurrentModel
      language={getMonacoLanguage(file.path)}
      value={file.content}
      theme={theme}
      onChange={value => setFileContent(file.path, value ?? '')}
      onMount={ed => {
        editorRef.current = ed
        setActivePane(pane)
        // Whichever pane's Monaco instance last had real focus becomes "the" active editor/pane —
        // so Ctrl+S and the Edit/Selection/Go menu actions target whichever split you're typing in.
        ed.onDidFocusEditorText(() => setActivePane(pane))
        setReady(true)
      }}
      options={{
        fontSize: 13,
        fontFamily: 'Consolas, "Courier New", monospace',
        minimap: { enabled: true },
        automaticLayout: true,
        readOnly: file.readOnly,
        scrollBeyondLastLine: false,
        glyphMargin: true,
        'semanticHighlighting.enabled': true,
        inlineSuggest: { enabled: true }
      }}
    />
  )
}
