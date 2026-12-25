import { useEffect, useRef } from 'react'
import { editor } from 'monaco-editor'
import '@/monaco-setup'
import type { OpenFile } from '@/stores/editorStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { getMonacoLanguage } from '@/lib/monacoLanguage'
import { basename } from '@/utils/path'

/** Two versions of a file side by side, read-only. */
export default function DiffPane({ file }: { file: OpenFile }) {
  const container = useRef<HTMLDivElement>(null)
  const theme = useSettingsStore(s => s.theme)

  useEffect(() => { editor.setTheme(theme === 'dark' ? 'vs-dark' : 'light') }, [theme])

  useEffect(() => {
    const diff = editor.createDiffEditor(container.current!, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Courier New", monospace',
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      hideUnchangedRegions: { enabled: true },
      // Below this width it falls back to a single column; the default, 900, would do so on most screens.
      renderSideBySideInlineBreakpoint: 480
    })
    const language = getMonacoLanguage(basename(file.diffOf ?? ''))
    const original = editor.createModel(file.original ?? '', language)
    const modified = editor.createModel(file.content, language)
    diff.setModel({ original, modified })
    return () => { diff.dispose(); original.dispose(); modified.dispose() }
  }, [file.original, file.content, file.diffOf])

  return <div ref={container} className="h-full" />
}
