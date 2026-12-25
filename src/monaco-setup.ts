import * as monaco from 'monaco-editor'
import { loader } from '@monaco-editor/react'
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker'
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker'
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker'
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker'

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    switch (label) {
      case 'json': return new jsonWorker()
      case 'css': case 'scss': case 'less': return new cssWorker()
      case 'html': case 'handlebars': case 'razor': return new htmlWorker()
      case 'typescript': case 'javascript': return new tsWorker()
      default: return new editorWorker()
    }
  }
}

// Every open file is its own model, and TypeScript would treat them all as one program: without
// "force", two unrelated scripts that both declare `x` would report each other as errors.
// The editor can't see node_modules either, so "cannot find module" is never a real error here.
const ts = monaco.typescript.typescriptDefaults
ts.setCompilerOptions({
  ...ts.getCompilerOptions(),
  moduleDetection: 3, // Force
  jsx: monaco.typescript.JsxEmit.Preserve
})
ts.setDiagnosticsOptions({ ...ts.getDiagnosticsOptions(), diagnosticCodesToIgnore: [2307, 2792, 2875, 7016, 7026] })

loader.config({ monaco })
