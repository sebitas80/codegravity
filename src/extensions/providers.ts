import * as monaco from 'monaco-editor'
import { setCovered } from '@/lsp/client'
import { openPath, runAnywhere, type ExtensionHost } from './host'
import { fromSpan, pathOf, toPoint, toSpan } from './editorBridge'
import { toMonacoId } from './languageIds'
import { toLanguageConfiguration } from './grammars'

/** What extensions know about languages, offered to the code editor. The other side is src-tauri/host/languages.cjs. */

const { languages } = monaco
type Model = monaco.editor.ITextModel
type Token = monaco.CancellationToken
interface Entry { host: ExtensionHost; id: number; kind: string; off: monaco.IDisposable[]; changed: monaco.Emitter<any>; covers: string[] }

const entries = new Map<string, Entry>()
const configurations = new Map<string, monaco.IDisposable>()
let calls = 0

monaco.editor.registerCommand('codegravity.run', (_accessor, key: string, ref: string) => { for (const e of entries.values()) if (e.host.key === key) { void e.host.call('ref/run', { ref }).catch(err => console.debug('extension', err)); return } })
monaco.editor.registerLinkOpener({
  open(uri) {
    if (uri.scheme !== 'command') return false
    let args: unknown[] = []
    try { args = [JSON.parse(uri.query || '[]')].flat() } catch { /* none */ }
    runAnywhere(uri.path, args)
    return true
  }
})

/** Shares the texts that extensions make up, which Monaco needs to show the places in them. */
async function loadTexts(host: ExtensionHost, places: { path: string | null; uri: string }[]) {
  await Promise.all([...new Map(places.map(p => [p.uri, p])).values()].slice(0, 20).map(async ({ path, uri }) => {
    const target = path ? monaco.Uri.file(openPath(path) ?? path) : monaco.Uri.parse(uri)
    if (monaco.editor.getModel(target)) return
    const text = path ? await window.codegravity.fsReadFile(path).then(r => r.success && !r.isBinary ? r.content : null) : await host.call<string | null>('language/text', { uri }).catch(() => null)
    if (text !== null && !monaco.editor.getModel(target)) monaco.editor.createModel(text, undefined, target)
  }))
}

export function register(host: ExtensionHost, { id, kind, selector, meta }: { id: number; kind: string; selector: { language?: string; scheme?: string; pattern?: string }[]; meta: any }) {
  const entry: Entry = { host, id, kind, off: [], changed: new monaco.Emitter(), covers: [] }
  entries.set(`${host.key}/${id}`, entry)
  // The process checks each file again, with VS Code's own names for the languages.
  const where: monaco.languages.LanguageFilter[] = selector.filter(s => !s.scheme || s.scheme === 'file' || s.scheme === '*').map(s => ({ language: s.language ? toMonacoId(s.language) : '*', pattern: s.pattern }))
  if (!where.length) return
  if (kind === 'definition') { entry.covers = selector.flatMap(s => s.language && s.language !== '*' ? [toMonacoId(s.language)] : []); cover() }

  async function ask<T = any>(model: Model, args: object, token?: Token, name = kind): Promise<T | null> {
    const path = pathOf(model.uri)
    if (!path || !host.running) return null
    host.sync()
    const call = ++calls, off = token?.onCancellationRequested(() => host.tell('language/cancel', { call }))
    try { return await host.call('language/ask', { id, kind: name, path, call, args }) } finally { off?.dispose() }
  }
  const quiet = <T = any>(...args: Parameters<typeof ask>) => ask<T>(...args).catch(() => null)
  const resolve = (ref: string | undefined) => ref ? host.call('language/resolve', { id, kind, ref }).catch(() => null) : Promise.resolve(null)
  const command = (c: any): monaco.languages.Command | undefined => c && { id: c.ref ? 'codegravity.run' : '', title: c.title ?? '', tooltip: c.tooltip, arguments: c.ref ? [host.key, c.ref] : undefined }
  const edit = (e: any): monaco.languages.TextEdit => ({ range: fromSpan(e.range), text: e.text })
  const places = async (model: Model, position: monaco.IPosition, token: Token, more = {}) => {
    const found = await quiet<any[]>(model, { position: toPoint(position), ...more }, token) ?? []
    await loadTexts(host, found)
    return found.map((l): monaco.languages.LocationLink => ({ uri: l.path ? monaco.Uri.file(openPath(l.path) ?? l.path) : monaco.Uri.parse(l.uri), range: fromSpan(l.range), originSelectionRange: l.origin && fromSpan(l.origin) }))
  }
  const legend = { tokenTypes: meta.legend?.types ?? [], tokenModifiers: meta.legend?.modifiers ?? [] }
  const none = () => {}
  const changed = entry.changed.event
  const name = host.extensions[0].name

  const make: Record<string, () => monaco.IDisposable> = {
    completion() {
      const items = new WeakMap<object, any>()
      const convert = (i: any, fallback: any): monaco.languages.CompletionItem => {
        const label = typeof i.label === 'string' ? i.label : i.label.label
        const item: monaco.languages.CompletionItem = {
          label: i.label, kind: KINDS[i.kind] ?? languages.CompletionItemKind.Text, insertText: i.insertText ?? label, insertTextRules: i.snippet ? languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range: !i.range ? fallback : i.range.insert ? { insert: fromSpan(i.range.insert), replace: fromSpan(i.range.replace) } : fromSpan(i.range),
          detail: i.detail, documentation: i.documentation, sortText: i.sortText, filterText: i.filterText, preselect: i.preselect, commitCharacters: i.commitCharacters, tags: i.tags, additionalTextEdits: i.edits?.map(edit), command: command(i.command)
        }
        items.set(item, i)
        return item
      }
      return languages.registerCompletionItemProvider(where, {
        triggerCharacters: meta.characters,
        async provideCompletionItems(model, position, context, token) {
          const word = model.getWordUntilPosition(position)
          const fallback = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: position.column }
          const found = await quiet(model, { position: toPoint(position), trigger: context.triggerKind, character: context.triggerCharacter }, token)
          return { incomplete: !!found?.incomplete, suggestions: found?.items.map((i: any) => convert(i, fallback)) ?? [] }
        },
        resolveCompletionItem: !meta.resolve ? undefined : async item => {
          const full = await resolve(items.get(item)?.ref)
          if (!full) return item
          const { detail, documentation, additionalTextEdits, command } = convert(full, item.range)
          return Object.assign(item, { detail: detail ?? item.detail, documentation: documentation ?? item.documentation, additionalTextEdits: additionalTextEdits ?? item.additionalTextEdits, command: command ?? item.command })
        }
      })
    },
    inlineCompletion: () => languages.registerInlineCompletionsProvider(where, {
      async provideInlineCompletions(model, position, context, token) {
        const found = await quiet<any[]>(model, { position: toPoint(position), trigger: context.triggerKind }, token)
        return { items: (found ?? []).map(i => ({ insertText: i.snippet ? { snippet: i.text } : i.text, range: i.range && fromSpan(i.range), filterText: i.filterText, command: command(i.command) })) }
      },
      disposeInlineCompletions: none
    }),
    hover: () => languages.registerHoverProvider(where, { async provideHover(model, position, token) { const h = await quiet(model, { position: toPoint(position) }, token); return h && { contents: h.contents, range: h.range && fromSpan(h.range) } } }),
    definition: () => languages.registerDefinitionProvider(where, { provideDefinition: places }),
    declaration: () => languages.registerDeclarationProvider(where, { provideDeclaration: places }),
    typeDefinition: () => languages.registerTypeDefinitionProvider(where, { provideTypeDefinition: places }),
    implementation: () => languages.registerImplementationProvider(where, { provideImplementation: places }),
    reference: () => languages.registerReferenceProvider(where, { provideReferences: (model, position, context, token) => places(model, position, token, { includeDeclaration: context.includeDeclaration }) }),
    highlight: () => languages.registerDocumentHighlightProvider(where, { provideDocumentHighlights: async (model, position, token) => (await quiet<any[]>(model, { position: toPoint(position) }, token))?.map(h => ({ range: fromSpan(h.range), kind: h.kind })) }),
    symbol() {
      const convert = (s: any): monaco.languages.DocumentSymbol => ({ name: s.name || '…', detail: s.detail, kind: s.kind, tags: s.tags ?? [], range: fromSpan(s.range), selectionRange: fromSpan(s.selection), children: s.children?.map(convert) })
      return languages.registerDocumentSymbolProvider(where, { displayName: name, provideDocumentSymbols: async (model, token) => (await quiet<any[]>(model, {}, token))?.map(convert) })
    },
    codeAction: () => languages.registerCodeActionProvider(where, {
      async provideCodeActions(model, range, context, token) {
        const found = await quiet<any[]>(model, { range: toSpan(range), only: context.only, trigger: context.trigger }, token) ?? []
        return { actions: found.map(a => ({ title: a.title, kind: a.kind, isPreferred: a.preferred, disabled: a.disabled, diagnostics: context.markers, command: command({ title: a.title, ref: a.ref }) })), dispose: none }
      }
    }, { providedCodeActionKinds: meta.kinds }),
    codeLens() {
      const refs = new WeakMap<object, string>()
      const convert = (l: any): monaco.languages.CodeLens => { const lens = { range: fromSpan(l.range), command: command(l.command) }; refs.set(lens, l.ref); return lens }
      return languages.registerCodeLensProvider(where, {
        onDidChange: changed, provideCodeLenses: async (model, token) => ({ lenses: (await quiet<any[]>(model, {}, token) ?? []).map(convert), dispose: none }),
        resolveCodeLens: async (_model, lens) => { const full = lens.command ? null : await resolve(refs.get(lens)); return full ? { ...lens, command: command(full.command) } : lens }
      })
    },
    format: () => languages.registerDocumentFormattingEditProvider(where, { displayName: name, provideDocumentFormattingEdits: async (model, options, token) => (await quiet<any[]>(model, { options }, token))?.map(edit) }),
    formatRange: () => languages.registerDocumentRangeFormattingEditProvider(where, { displayName: name, provideDocumentRangeFormattingEdits: async (model, range, options, token) => (await quiet<any[]>(model, { range: toSpan(range), options }, token))?.map(edit) }),
    formatType: () => languages.registerOnTypeFormattingEditProvider(where, { autoFormatTriggerCharacters: meta.characters ?? [], provideOnTypeFormattingEdits: async (model, position, character, options, token) => (await quiet<any[]>(model, { position: toPoint(position), character, options }, token))?.map(edit) }),
    rename: () => languages.registerRenameProvider(where, {
      // The change is made there, as it may touch files that aren't open.
      provideRenameEdits: async (model, position, newName, token) => { try { return await ask(model, { position: toPoint(position), name: newName }, token) ? { edits: [] } : null } catch (err: any) { return { edits: [], rejectReason: String(err.message) } } },
      resolveRenameLocation: !meta.where ? undefined : async (model, position, token) => {
        const word = model.getWordAtPosition(position), usual = { range: new monaco.Range(position.lineNumber, word?.startColumn ?? position.column, position.lineNumber, word?.endColumn ?? position.column), text: word?.word ?? '' }
        try { const at = await ask(model, { position: toPoint(position) }, token, 'renameWhere'); return at ? { range: fromSpan(at.range), text: at.text ?? model.getValueInRange(fromSpan(at.range)) } : usual } catch (err: any) { return { ...usual, rejectReason: String(err.message) } }
      }
    }),
    signature: () => languages.registerSignatureHelpProvider(where, {
      signatureHelpTriggerCharacters: meta.characters, signatureHelpRetriggerCharacters: meta.again,
      async provideSignatureHelp(model, position, token, context) {
        const value = await quiet(model, { position: toPoint(position), trigger: context.triggerKind, character: context.triggerCharacter, again: context.isRetrigger }, token)
        return value?.signatures.length ? { value, dispose: none } : null
      }
    }),
    folding: () => languages.registerFoldingRangeProvider(where, { onDidChange: changed, provideFoldingRanges: async (model, _context, token) => (await quiet<any[]>(model, {}, token))?.map(f => ({ start: f.start + 1, end: f.end + 1, kind: [undefined, languages.FoldingRangeKind.Comment, languages.FoldingRangeKind.Imports, languages.FoldingRangeKind.Region][f.kind ?? 0] })) }),
    selection: () => languages.registerSelectionRangeProvider(where, { provideSelectionRanges: async (model, positions, token) => (await quiet<any[]>(model, { positions: positions.map(toPoint) }, token))?.map(all => all.map((r: any) => ({ range: fromSpan(r) }))) }),
    inlayHint() {
      const refs = new WeakMap<object, string>()
      const convert = (h: any): monaco.languages.InlayHint => {
        const hint = { position: { lineNumber: h.position.line + 1, column: h.position.character + 1 }, kind: h.kind, paddingLeft: h.paddingLeft, paddingRight: h.paddingRight, tooltip: h.tooltip, textEdits: h.edits?.map(edit), label: typeof h.label === 'string' ? h.label : h.label.map((p: any) => ({ label: p.label, tooltip: p.tooltip, command: command(p.command) })) }
        refs.set(hint, h.ref)
        return hint
      }
      return languages.registerInlayHintsProvider(where, {
        onDidChangeInlayHints: changed, provideInlayHints: async (model, range, token) => ({ hints: (await quiet<any[]>(model, { range: toSpan(range) }, token) ?? []).map(convert), dispose: none }),
        resolveInlayHint: async hint => { const full = await resolve(refs.get(hint)); return full ? { ...hint, ...convert(full), position: hint.position } : hint }
      })
    },
    link() {
      const refs = new WeakMap<object, string>()
      const convert = (l: any): monaco.languages.ILink => { const link = { range: fromSpan(l.range), url: l.url, tooltip: l.tooltip }; refs.set(link, l.ref); return link }
      return languages.registerLinkProvider(where, { provideLinks: async (model, token) => ({ links: (await quiet<any[]>(model, {}, token) ?? []).map(convert) }), resolveLink: async link => { const full = link.url ? null : await resolve(refs.get(link)); return full ? { ...link, url: full.url } : link } })
    },
    color: () => languages.registerColorProvider(where, {
      provideDocumentColors: async (model, token) => (await quiet<any[]>(model, {}, token))?.map(c => ({ range: fromSpan(c.range), color: c.color })) ?? [],
      provideColorPresentations: async (model, info, token) => (await quiet<any[]>(model, { color: info.color, range: toSpan(info.range) }, token, 'colorText'))?.map(c => ({ label: c.label, textEdit: c.edit && edit(c.edit), additionalTextEdits: c.edits?.map(edit) })) ?? []
    }),
    semantic: () => languages.registerDocumentSemanticTokensProvider(where, {
      onDidChange: changed, getLegend: () => legend, provideDocumentSemanticTokens: async (model, _last, token) => { const r = await quiet(model, {}, token); return r && { data: new Uint32Array(r.data) } }, releaseDocumentSemanticTokens: none
    }),
    semanticRange: () => languages.registerDocumentRangeSemanticTokensProvider(where, { getLegend: () => legend, provideDocumentRangeSemanticTokens: async (model, range, token) => { const r = await quiet(model, { range: toSpan(range) }, token); return r && { data: new Uint32Array(r.data) } } }),
    linked: () => languages.registerLinkedEditingRangeProvider(where, { provideLinkedEditingRanges: async (model, position, token) => { const r = await quiet(model, { position: toPoint(position) }, token); return r && { ranges: r.ranges.map(fromSpan), wordPattern: r.pattern ? new RegExp(r.pattern) : undefined } } })
  }
  const off = make[kind]?.()
  if (off) entry.off.push(off)
}

const K = languages.CompletionItemKind
/** VS Code's kinds, in the order of its API. */
const KINDS = [K.Text, K.Method, K.Function, K.Constructor, K.Field, K.Variable, K.Class, K.Interface, K.Module, K.Property, K.Unit, K.Value, K.Enum, K.Keyword, K.Snippet, K.Color, K.File, K.Reference, K.Folder, K.EnumMember, K.Constant, K.Struct, K.Event, K.Operator, K.TypeParameter, K.User, K.Issue]

/** The app's own language servers step aside where an extension does their work. */
const cover = () => setCovered(new Set([...entries.values()].flatMap(e => e.covers)))

function drop(key: string) {
  const entry = entries.get(key)
  if (!entry) return
  entries.delete(key)
  entry.off.forEach(d => d.dispose())
  entry.changed.dispose()
  if (entry.covers.length) cover()
}
export const unregister = (host: ExtensionHost, id: number) => drop(`${host.key}/${id}`)
export const changed = (host: ExtensionHost, id: number) => entries.get(`${host.key}/${id}`)?.changed.fire(undefined)
export function configure(host: ExtensionHost, { key, language, configuration }: { key: number; language?: string; configuration?: any }) {
  const name = `${host.key}/${key}`
  configurations.get(name)?.dispose()
  configurations.delete(name)
  if (language) configurations.set(name, languages.setLanguageConfiguration(toMonacoId(language), toLanguageConfiguration(configuration)))
}
/** A process has ended. */
export function forget(host: ExtensionHost) {
  for (const [key, entry] of [...entries]) if (entry.host === host) drop(key)
  for (const [key, off] of [...configurations]) if (key.startsWith(`${host.key}/`)) { off.dispose(); configurations.delete(key) }
}
