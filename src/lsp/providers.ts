import * as monaco from 'monaco-editor'
import { useEditorStore } from '@/stores/editorStore'
import { appPath, pathKey, type LspClient } from './client'

// What the protocol and Monaco call the same things. Positions count from 0 there and from 1 here.
interface Position { line: number; character: number }
interface Range { start: Position; end: Position }
interface TextEdit { range: Range; newText: string }
interface Location { uri: string; range: Range }
interface LocationLink { targetUri: string; targetSelectionRange: Range }
type Markup = string | { kind?: string; language?: string; value: string }

const { languages } = monaco

const toPosition = (p: monaco.IPosition): Position => ({ line: p.lineNumber - 1, character: p.column - 1 })
const fromRange = (r: Range): monaco.IRange => ({
  startLineNumber: r.start.line + 1, startColumn: r.start.character + 1,
  endLineNumber: r.end.line + 1, endColumn: r.end.character + 1
})
const fromEdit = (e: TextEdit): monaco.languages.TextEdit => ({ range: fromRange(e.range), text: e.newText })

function fromMarkup(m: Markup | undefined): monaco.IMarkdownString | undefined {
  if (!m) return undefined
  if (typeof m === 'string') return { value: m }
  return { value: m.language ? `\`\`\`${m.language}\n${m.value}\n\`\`\`` : m.value }
}

/** The protocol's completion kinds, from 1 on, by Monaco's name. */
const COMPLETION_KINDS = [
  'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property', 'Unit', 'Value',
  'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'
] as const

/** Files the results point to and aren't open need a model, or Monaco can't preview them. */
async function loadModels(uris: string[]) {
  const known = new Set(monaco.editor.getModels().map(m => pathKey(m.uri)))
  await Promise.all([...new Set(uris)].filter(uri => !known.has(pathKey(uri))).slice(0, 50).map(async uri => {
    const path = appPath(uri)
    const res = await window.codegravity.fsReadFile(path)
    const target = monaco.Uri.file(path)
    if (res.success && !res.isBinary && !monaco.editor.getModel(target)) monaco.editor.createModel(res.content, undefined, target)
  }))
}

function toLocations(result: Location | (Location | LocationLink)[] | null): monaco.languages.Location[] {
  if (!result) return []
  return (Array.isArray(result) ? result : [result]).map(l => 'targetUri' in l
    ? { uri: monaco.Uri.file(appPath(l.targetUri)), range: fromRange(l.targetSelectionRange) }
    : { uri: monaco.Uri.file(appPath(l.uri)), range: fromRange(l.range) })
}

/** Applies a rename: open files change in the editor (and can be undone there), the rest on disk. */
async function toWorkspaceEdit(edit: { changes?: Record<string, TextEdit[]>; documentChanges?: { textDocument?: { uri: string }; edits?: TextEdit[] }[] } | null): Promise<monaco.languages.WorkspaceEdit> {
  const files = new Map<string, TextEdit[]>(Object.entries(edit?.changes ?? {}))
  for (const change of edit?.documentChanges ?? []) {
    if (change.textDocument && change.edits) files.set(change.textDocument.uri, [...files.get(change.textDocument.uri) ?? [], ...change.edits])
  }
  const edits: monaco.languages.IWorkspaceTextEdit[] = []
  for (const [uri, changes] of files) {
    const model = monaco.editor.getModels().find(m => pathKey(m.uri) === pathKey(uri))
    const path = appPath(uri)
    if (model && !monaco.editor.getEditors().some(e => e.getModel() === model) && useEditorStore.getState().openFiles.some(f => f.path === path)) {
      // In a tab that isn't in front: nobody is listening to its model, so the tab is told here.
      model.pushEditOperations([], changes.map(fromEdit), () => null)
      useEditorStore.getState().setFileContent(path, model.getValue())
      continue
    }
    if (model) {
      edits.push(...changes.map(c => ({ resource: model.uri, versionId: undefined, textEdit: fromEdit(c) })))
      continue
    }
    const file = await window.codegravity.fsReadFile(path)
    if (!file.success || file.isBinary) continue
    const scratch = monaco.editor.createModel(file.content, 'plaintext')
    scratch.applyEdits(changes.map(fromEdit))
    await window.codegravity.fsWriteFile(path, scratch.getValue())
    scratch.dispose()
  }
  return { edits }
}

/** Registers what the server says it can do. */
export function registerProviders(client: LspClient): monaco.IDisposable[] {
  const { capabilities: can, server: { languages: selector } } = client
  const list: monaco.IDisposable[] = []

  if (can.completionProvider) {
    // Monaco hands an item back when it's selected; the server wants its own to add the details.
    const originals = new WeakMap<monaco.languages.CompletionItem, any>()
    list.push(languages.registerCompletionItemProvider(selector, {
      triggerCharacters: can.completionProvider.triggerCharacters,
      async provideCompletionItems(model, position, context, token) {
        const result = await client.ask<any>(model, 'textDocument/completion', {
          position: toPosition(position),
          context: { triggerKind: context.triggerKind + 1, triggerCharacter: context.triggerCharacter }
        }, token)
        const word = model.getWordUntilPosition(position)
        const wordRange = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: position.column }
        const items: any[] = Array.isArray(result) ? result : result?.items ?? []
        return {
          incomplete: result?.isIncomplete ?? false,
          suggestions: items.map(item => {
            const edit = item.textEdit
            const range = !edit ? wordRange : edit.range ? fromRange(edit.range) : { insert: fromRange(edit.insert), replace: fromRange(edit.replace) }
            const suggestion: monaco.languages.CompletionItem = {
              label: item.labelDetails ? { label: item.label, detail: item.labelDetails.detail, description: item.labelDetails.description } : item.label,
              kind: languages.CompletionItemKind[COMPLETION_KINDS[(item.kind ?? 1) - 1] ?? 'Text'],
              insertText: edit?.newText ?? item.insertText ?? item.label,
              insertTextRules: item.insertTextFormat === 2 ? languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
              range,
              detail: item.detail,
              documentation: fromMarkup(item.documentation),
              sortText: item.sortText,
              filterText: item.filterText,
              preselect: item.preselect,
              commitCharacters: item.commitCharacters,
              additionalTextEdits: item.additionalTextEdits?.map(fromEdit),
              tags: item.deprecated || item.tags?.includes(1) ? [languages.CompletionItemTag.Deprecated] : undefined
            }
            originals.set(suggestion, item)
            return suggestion
          })
        }
      },
      async resolveCompletionItem(suggestion) {
        const original = originals.get(suggestion)
        if (!original || !can.completionProvider.resolveProvider) return suggestion
        const full = await client.resolve<any>('completionItem/resolve', original)
        if (!full) return suggestion
        suggestion.detail = full.detail ?? suggestion.detail
        suggestion.documentation = fromMarkup(full.documentation) ?? suggestion.documentation
        suggestion.additionalTextEdits = full.additionalTextEdits?.map(fromEdit) ?? suggestion.additionalTextEdits
        return suggestion
      }
    }))
  }

  if (can.hoverProvider) list.push(languages.registerHoverProvider(selector, {
    async provideHover(model, position, token) {
      const hover = await client.ask<{ contents: Markup | Markup[]; range?: Range }>(model, 'textDocument/hover', { position: toPosition(position) }, token)
      if (!hover) return null
      const contents = (Array.isArray(hover.contents) ? hover.contents : [hover.contents]).map(c => fromMarkup(c)!).filter(c => c?.value)
      return { contents, range: hover.range && fromRange(hover.range) }
    }
  }))

  if (can.definitionProvider) list.push(languages.registerDefinitionProvider(selector, {
    async provideDefinition(model, position, token) {
      const found = toLocations(await client.ask(model, 'textDocument/definition', { position: toPosition(position) }, token))
      await loadModels(found.map(l => l.uri.toString()))
      return found
    }
  }))

  if (can.referencesProvider) list.push(languages.registerReferenceProvider(selector, {
    async provideReferences(model, position, context, token) {
      const found = toLocations(await client.ask(model, 'textDocument/references', { position: toPosition(position), context }, token))
      await loadModels(found.map(l => l.uri.toString()))
      return found
    }
  }))

  if (can.renameProvider) list.push(languages.registerRenameProvider(selector, {
    async provideRenameEdits(model, position, newName, token) {
      return toWorkspaceEdit(await client.ask(model, 'textDocument/rename', { position: toPosition(position), newName }, token))
    }
  }))

  if (can.documentFormattingProvider) list.push(languages.registerDocumentFormattingEditProvider(selector, {
    async provideDocumentFormattingEdits(model, options, token) {
      return (await client.ask<TextEdit[]>(model, 'textDocument/formatting', { options }, token))?.map(fromEdit)
    }
  }))

  if (can.signatureHelpProvider) list.push(languages.registerSignatureHelpProvider(selector, {
    signatureHelpTriggerCharacters: can.signatureHelpProvider.triggerCharacters,
    signatureHelpRetriggerCharacters: can.signatureHelpProvider.retriggerCharacters,
    async provideSignatureHelp(model, position, token) {
      const help = await client.ask<any>(model, 'textDocument/signatureHelp', { position: toPosition(position) }, token)
      if (!help?.signatures?.length) return null
      return {
        value: {
          activeSignature: help.activeSignature ?? 0,
          activeParameter: help.activeParameter ?? 0,
          signatures: help.signatures.map((s: any) => ({
            ...s,
            documentation: fromMarkup(s.documentation),
            parameters: (s.parameters ?? []).map((p: any) => ({ ...p, documentation: fromMarkup(p.documentation) }))
          }))
        },
        dispose() {}
      }
    }
  }))

  if (can.documentSymbolProvider) list.push(languages.registerDocumentSymbolProvider(selector, {
    async provideDocumentSymbols(model, token) {
      const convert = (s: any): monaco.languages.DocumentSymbol => {
        const range = fromRange(s.range ?? s.location.range)
        return {
          name: s.name, detail: s.detail ?? '', kind: s.kind - 1, tags: [], range,
          selectionRange: s.selectionRange ? fromRange(s.selectionRange) : range, children: s.children?.map(convert)
        }
      }
      return (await client.ask<any[]>(model, 'textDocument/documentSymbol', {}, token))?.map(convert)
    }
  }))

  return list
}
