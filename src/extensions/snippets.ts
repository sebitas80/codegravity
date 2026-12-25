import * as monaco from 'monaco-editor'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { parseJsonc } from './json'

interface Snippet { prefix?: string | string[]; body?: string | string[]; description?: string | string[]; scope?: string }

/** Monaco has one language where VS Code has two. */
const MONACO_IDS: Record<string, string> = { javascriptreact: 'javascript', typescriptreact: 'typescript', shellscript: 'shell', jsonc: 'json' }
const text = (value: string | string[] | undefined, between: string) => Array.isArray(value) ? value.join(between) : value ?? ''

let registered: monaco.IDisposable[] = []
let round = 0

async function register() {
  const mine = ++round
  const byLanguage = new Map<string, Map<string, Omit<monaco.languages.CompletionItem, 'range'>>>()
  for (const extension of useExtensionsStore.getState().installed) {
    for (const { language, path } of extension.snippets) {
      const res = await window.codegravity.extRead(extension.id, path)
      let file: Record<string, Snippet> = {}
      try { if (res.success) file = parseJsonc(res.content) } catch { /* a broken file is skipped */ }
      for (const [name, snippet] of Object.entries(file)) {
        if (!snippet?.body) continue
        for (const target of (language ?? snippet.scope ?? '').split(',').map(l => l.trim()).filter(Boolean)) {
          const id = MONACO_IDS[target] ?? target
          const items = byLanguage.get(id) ?? byLanguage.set(id, new Map()).get(id)!
          for (const prefix of [snippet.prefix ?? []].flat()) {
            items.set(`${prefix}\n${name}`, {
              label: { label: prefix, description: name },
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: text(snippet.body, '\n'),
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: extension.name,
              documentation: text(snippet.description, ' ')
            })
          }
        }
      }
    }
  }
  if (mine !== round) return
  registered.forEach(r => r.dispose())
  registered = [...byLanguage].map(([language, items]) => monaco.languages.registerCompletionItemProvider(language, {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position)
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: position.column }
      return { suggestions: [...items.values()].map(item => ({ ...item, range })) }
    }
  }))
}

let started = false
/** Called once, when the code editor loads. */
export function startSnippets() {
  if (started) return
  started = true
  useExtensionsStore.subscribe((state, before) => { if (state.installed !== before.installed) void register() })
  void register()
}
