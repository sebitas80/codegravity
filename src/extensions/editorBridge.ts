import * as monaco from 'monaco-editor'
import { useEditorStore } from '@/stores/editorStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { activeEditor } from '@/lib/monacoRef'
import { menuOf } from './contributions'
import { allHosts, openPath, runAnywhere, tellAll, type ExtensionHost } from './host'
import { enabledExtensions } from './languageIds'
import { setContext } from './when'

/** The code editor as extensions see it and change it: selections, edits, decorations and problems. */

type Editor = monaco.editor.IStandaloneCodeEditor
interface Point { line: number; character: number }
interface Span { start: Point; end: Point }
interface Selection { anchor: Point; active: Point }

const SEVERITY = [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning, monaco.MarkerSeverity.Info, monaco.MarkerSeverity.Hint]
export const toPoint = (p: monaco.IPosition): Point => ({ line: p.lineNumber - 1, character: p.column - 1 })
export const toSpan = (r: monaco.IRange): Span => ({ start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } })
export const fromSpan = (r: Span): monaco.IRange => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 })
const fromSelection = (s: Selection) => new monaco.Selection(s.anchor.line + 1, s.anchor.character + 1, s.active.line + 1, s.active.character + 1)
const toSelection = (s: monaco.Selection): Selection => ({ anchor: { line: s.selectionStartLineNumber - 1, character: s.selectionStartColumn - 1 }, active: { line: s.positionLineNumber - 1, character: s.positionColumn - 1 } })

export const pathOf = (uri: monaco.Uri) => useEditorStore.getState().openFiles.find(f => monaco.Uri.file(f.path).toString() === uri.toString())?.path
const modelOf = (path: string) => monaco.editor.getModel(monaco.Uri.file(openPath(path) ?? path))
const editors = () => monaco.editor.getEditors() as Editor[]
const editorFor = (path: string) => { const model = modelOf(path), active = activeEditor(); return model ? active?.getModel() === model ? active : editors().find(e => e.getModel() === model) : undefined }

// ───── What the editor tells ─────

const pending = new Map<Editor, { timer: ReturnType<typeof setTimeout>; kind?: number }>()
function describe(editor: Editor, kind?: number) {
  const model = editor.getModel(), path = model && pathOf(model.uri)
  if (!path) return null
  const { tabSize, insertSpaces } = model.getOptions()
  return { path, selections: (editor.getSelections() ?? []).map(toSelection), visible: editor.getVisibleRanges().map(toSpan), options: { tabSize, insertSpaces }, kind }
}
function send(editor: Editor) {
  const waiting = pending.get(editor)
  if (!waiting) return
  clearTimeout(waiting.timer)
  pending.delete(editor)
  const now = describe(editor, waiting.kind)
  if (now) tellAll('selection', now)
}
export const sendSelection = () => [...pending.keys()].forEach(send)
/** To a process that has just started. */
export function sendAll(host: ExtensionHost) { for (const editor of editors()) { const now = describe(editor); if (now) host.tell('selection', now) } }

export function startEditorBridge() {
  monaco.editor.onDidCreateEditor(created => {
    const editor = created as Editor
    const soon = (kind?: number, ms = 100) => { clearTimeout(pending.get(editor)?.timer); pending.set(editor, { kind: kind ?? pending.get(editor)?.kind, timer: setTimeout(() => send(editor), ms) }) }
    editor.onDidChangeCursorSelection?.(e => {
      setContext({ editorHasSelection: (editor.getSelections() ?? []).some(s => !s.isEmpty()), editorHasMultipleSelections: (editor.getSelections() ?? []).length > 1 })
      soon(e.source === 'mouse' ? 2 : e.source === 'keyboard' ? 1 : 3)
    })
    editor.onDidScrollChange?.(() => soon(undefined, 200))
    editor.onDidChangeModel?.(() => { soon(); drawAll() })
    editor.onMouseDown?.(e => { if (e.event.rightButton) addMenu(editor) })
    editor.onDidDispose(() => { clearTimeout(pending.get(editor)?.timer); pending.delete(editor) })
  })
  monaco.editor.onDidCreateModel(drawAll)
  monaco.editor.onDidChangeMarkers(() => {
    const items = monaco.editor.getModelMarkers({}).flatMap(m => {
      const path = pathOf(m.resource)
      // Extensions already know the ones they found themselves.
      return path ? [{ path, message: m.message, source: m.source, code: typeof m.code === 'object' ? m.code.value : m.code, severity: SEVERITY.indexOf(m.severity), owner: m.owner, range: toSpan(m) }] : []
    })
    for (const host of allHosts()) host.tell('diagnostics', { items: items.map(({ owner, ...i }) => ({ ...i, own: owner.startsWith(`${host.id}/`) || undefined })) })
  })
  writeColors()
  useExtensionsStore.subscribe((s, before) => { if (s.installed !== before.installed || s.theme !== before.theme) writeColors() })
}

export function setProblems(owner: string, path: string, items: { range: Span; message: string; severity: number; source?: string; code?: string; tags?: number[] }[]) {
  const model = modelOf(path)
  if (model) monaco.editor.setModelMarkers(model, owner, items.map(i => ({ ...fromSpan(i.range), message: i.message, source: i.source, code: i.code, tags: i.tags, severity: SEVERITY[i.severity] ?? monaco.MarkerSeverity.Info })))
}

/** What extensions add to the code's own menu, looked up each time it opens. */
const menus = new WeakMap<Editor, monaco.IDisposable[]>()
function addMenu(editor: Editor) {
  menus.get(editor)?.forEach(d => d.dispose())
  const model = editor.getModel(), path = model && pathOf(model.uri)
  menus.set(editor, !path ? [] : enabledExtensions().flatMap(e => menuOf(e, 'editor/context')).map((m, i) => editor.addAction({
    id: `extension.${i}.${m.command.id}`, label: m.command.short, contextMenuGroupId: m.group || 'z_commands', contextMenuOrder: m.order, run: () => runAnywhere(m.command.id, [uriArg(path)])
  })))
}
/** A file as the commands of extensions expect it. */
export const uriArg = (path: string) => ({ $mid: 1, ...monaco.Uri.file(path).toJSON() as object })

// ───── What extensions ask ─────

export function select(path: string, selections: Selection[]) {
  const editor = editorFor(path)
  if (!editor || !selections.length) return
  editor.setSelections(selections.map(fromSelection), 'extension')
  editor.revealPositionInCenterIfOutsideViewport({ lineNumber: selections[0].active.line + 1, column: selections[0].active.character + 1 })
}
const CURSORS = ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin'] as const
export function setOptions(path: string, options: { cursorStyle?: number; lineNumbers?: number; tabSize?: number | string; insertSpaces?: boolean | string }) {
  const { cursorStyle, lineNumbers, tabSize, insertSpaces } = options
  if (cursorStyle) editorFor(path)?.updateOptions({ cursorStyle: CURSORS[cursorStyle - 1] })
  if (lineNumbers !== undefined) editorFor(path)?.updateOptions({ lineNumbers: (['off', 'on', 'relative', 'interval'] as const)[lineNumbers] })
  modelOf(path)?.updateOptions({ ...(typeof tabSize === 'number' && { tabSize }), ...(typeof insertSpaces === 'boolean' && { insertSpaces }) })
}
export function scroll(path: string, range: Span, type: number) {
  const editor = editorFor(path)
  const how = (['revealRange', 'revealRangeInCenter', 'revealRangeInCenterIfOutsideViewport', 'revealRangeAtTop'] as const)[type] ?? 'revealRange'
  editor?.[how](fromSpan(range))
}
export function insertSnippet(path: string, text: string, selections?: Selection[]) {
  const editor = editorFor(path)
  if (!editor) return false
  if (selections?.length) editor.setSelections(selections.map(fromSelection))
  editor.focus()
  ;(editor.getContribution('snippetController2') as any)?.insert(text)
  return true
}

/** Changes a file that is open in a tab, keeping what can be undone. */
export function edit(path: string, edits: { range: Span; text: string }[], before = true, after = true): { selections?: Selection[] } | null {
  const open = openPath(path)
  if (!open || useEditorStore.getState().openFiles.find(f => f.path === open)?.readOnly) return null
  const plain = edits.map(e => ({ range: fromSpan(e.range), text: e.text, forceMoveMarkers: true }))
  const editor = editorFor(open)
  if (editor) {
    if (before) editor.pushUndoStop()
    editor.executeEdits('extension', plain)
    if (after) editor.pushUndoStop()
    return { selections: (editor.getSelections() ?? []).map(toSelection) }
  }
  // In a tab that isn't in front nobody listens to its model, so the tab is told here.
  const { setFileContent, openFiles } = useEditorStore.getState()
  const known = modelOf(open), model = known ?? monaco.editor.createModel(openFiles.find(f => f.path === open)!.content, 'plaintext')
  if (known) known.pushEditOperations([], plain, () => null)
  else model.applyEdits(plain)
  setFileContent(open, model.getValue())
  if (!known) model.dispose()
  return {}
}
/** A whole new text: only the part that differs changes, so that the cursor stays where it was. */
export function setText(path: string, text: string) {
  const open = openPath(path)
  if (!open) return
  const model = modelOf(open), old = model ? model.getValue() : useEditorStore.getState().openFiles.find(f => f.path === open)!.content
  if (!model) return useEditorStore.getState().setFileContent(open, text)
  if (model.getEOL() === '\r\n') text = text.replace(/\r?\n/g, '\r\n')
  if (old === text) return
  let start = 0, end = 0
  const most = Math.min(old.length, text.length)
  while (start < most && old[start] === text[start]) start++
  while (end < most - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++
  // Not between the two halves of a line's end or of a character.
  const half = (c: string | undefined) => c === '\n' || (c !== undefined && c >= '\uDC00' && c <= '\uDFFF')
  while (start > 0 && (half(old[start]) || half(text[start]))) start--
  while (end > 0 && half(old[old.length - end])) end--
  edit(open, [{ range: toSpan(monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(old.length - end))), text: text.slice(start, text.length - end) }])
}

const EDITOR_COMMANDS = /^(cursor|scroll|delete|lineBreak|tab$|outdent$|undo$|redo$|type$|replacePreviousChar$|paste$|cut$|selectAll$|editorScroll|revealLine$|createCursor$|expandLineSelection$|cancelSelection$|removeSecondaryCursors$|lastCursor|columnSelect$|jumpTo|leave|hideSuggest|acceptSelected|selectNext|selectPrev|closeParameterHints|closeFindWidget|editor\.)/
/** Runs one of the code editor's commands. Returns whether it has it. */
export async function runInEditor(id: string, args: any[]): Promise<boolean> {
  const editor = activeEditor(), name = id.replace(/^default:/, '')
  if (!editor) return false
  const action = editor.getAction(name)
  if (action) { await action.run(args[0]); return true }
  if (!EDITOR_COMMANDS.test(name)) return false
  editor.trigger('extension', name, args[0] ?? {})
  return true
}

const overrides = new Map<string, monaco.IDisposable>()
/** An extension wants what is typed to go through it, as Vim's keys do. */
export function override(host: ExtensionHost, id: string, on: boolean) {
  const key = `${host.id}|${id}`
  overrides.get(key)?.dispose()
  overrides.delete(key)
  if (on) overrides.set(key, monaco.editor.registerCommand(id, (_accessor, args) => {
    const path = activeEditor()?.getModel()?.uri
    if (!path || !pathOf(path)) { activeEditor()?.trigger('keyboard', id, args); return }
    host.sync(); sendSelection()
    host.tell('command', { id, args: args === undefined ? [] : [args] })
  }))
}

// ───── Decorations ─────

interface Item { range: Span; hover?: string[]; options?: any }
const types = new Map<string, any>()
const placed = new Map<string, { type: string; path: string; items: Item[]; model?: monaco.editor.ITextModel; ids: string[] }>()

const sheet = document.head.appendChild(document.createElement('style'))
const classes = new Map<string, string>()
function classFor(css: string, after = ''): string {
  if (!css) return ''
  const key = after + css
  let name = classes.get(key)
  if (!name) {
    classes.set(key, name = `ced-${classes.size}`)
    try { sheet.sheet!.insertRule(`.monaco-editor .${name}${after}{${css}}`, sheet.sheet!.cssRules.length) } catch { /* a style that can't be read */ }
  }
  return name
}
const color = (value: any): string => typeof value === 'string' ? value : value?.id ? `var(--vscode-${value.id.replace(/\./g, '-')})` : ''
const css = (style: any, names: string[]) => names.flatMap(n => {
  const value = /color$/i.test(n) ? color(style[n]) : style[n]
  return value === undefined || value === '' || value === null ? [] : [`${n.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}:${String(value).replace(/[{}]/g, '')}${/color|background/i.test(n) ? ' !important' : ''}`]
}).join(';')
const BOX = ['backgroundColor', 'border', 'borderColor', 'borderRadius', 'borderSpacing', 'borderStyle', 'borderWidth', 'outline', 'outlineColor', 'outlineStyle', 'outlineWidth']
const TEXT = ['color', 'fontStyle', 'fontWeight', 'textDecoration', 'cursor', 'opacity', 'letterSpacing']
const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&').replace(/\r?\n/g, '\\a ')}"`
function beside(style: any, where: '::before' | '::after') {
  if (!style) return ''
  const content = typeof style.contentText === 'string' ? `content:${quoted(style.contentText)}` : style.contentIconPath ? `content:url("${style.contentIconPath}")` : ''
  return content && classFor([content, 'white-space:pre', css(style, [...BOX, ...TEXT, 'margin', 'width', 'height']), style.width || style.height ? 'display:inline-block' : ''].filter(Boolean).join(';'), where)
}
function optionsFor(base: any, own: any): monaco.editor.IModelDecorationOptions {
  const mode = document.documentElement.classList.contains('light') || document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  const parts = [base, base?.[mode], own, own?.[mode]].filter(Boolean)
  const all = Object.assign({}, ...parts), side = (name: string) => parts.some(p => p[name]) ? Object.assign({}, ...parts.map(p => p[name] ?? {})) : undefined
  const ruler = all.overviewRulerColor
  return {
    className: classFor(css(all, BOX)) || undefined, inlineClassName: classFor(css(all, TEXT)) || undefined, isWholeLine: !!all.isWholeLine, stickiness: all.rangeBehavior ?? 0,
    beforeContentClassName: beside(side('before'), '::before') || undefined, afterContentClassName: beside(side('after'), '::after') || undefined, showIfCollapsed: true,
    glyphMarginClassName: all.gutterIconPath ? classFor(`background:url("${all.gutterIconPath}") center/${all.gutterIconSize ?? 'contain'} no-repeat`) : undefined,
    overviewRuler: ruler ? { color: ruler, position: all.overviewRulerLane ?? monaco.editor.OverviewRulerLane.Center } : undefined
  }
}
function draw(entry: typeof placed extends Map<string, infer T> ? T : never) {
  const model = modelOf(entry.path), base = types.get(entry.type)
  if (entry.model !== model) { entry.model = model ?? undefined; entry.ids = [] }
  if (!model) return
  entry.ids = model.deltaDecorations(entry.ids, !base ? [] : entry.items.map(i => ({ range: fromSpan(i.range), options: { ...optionsFor(base, i.options), description: 'extension', hoverMessage: i.hover?.length ? i.hover.map(value => ({ value, isTrusted: true, supportThemeIcons: true })) : undefined } })))
}
function drawAll() { for (const entry of placed.values()) if (entry.model !== (modelOf(entry.path) ?? undefined) || entry.model?.isDisposed()) draw(entry) }
export function decorationType(type: string, options?: any) {
  if (options) { types.set(type, options); return }
  types.delete(type)
  for (const [key, entry] of placed) if (entry.type === type) { if (!entry.model?.isDisposed()) draw(entry); placed.delete(key) }
}
export function decorate(type: string, path: string, items: Item[]) {
  const key = `${type}|${path}`, entry = placed.get(key) ?? { type, path, items, ids: [] }
  entry.items = items
  if (entry.model?.isDisposed()) entry.model = undefined
  placed.set(key, entry)
  draw(entry)
  if (!items.length) placed.delete(key)
}
/** A process has ended: what it painted goes with it. */
export function forget(host: ExtensionHost) {
  for (const type of [...types.keys()]) if (type.startsWith(`${host.key}/`)) decorationType(type)
  for (const [key, off] of overrides) if (key.startsWith(`${host.id}|`)) { off.dispose(); overrides.delete(key) }
  for (const m of monaco.editor.getModelMarkers({})) if (m.owner.startsWith(`${host.id}/`)) { const model = monaco.editor.getModel(m.resource); if (model) monaco.editor.setModelMarkers(model, m.owner, []) }
}

/** The colours that extensions define, which Monaco knows nothing of. */
const colors = document.head.appendChild(document.createElement('style'))
function writeColors() {
  const theme = useExtensionsStore.getState().theme
  const own = enabledExtensions().flatMap(e => [e.contributes.colors ?? []].flat()).filter((c: any) => typeof c?.id === 'string')
  const rules = (mode: 'dark' | 'light') => own.map((c: any) => {
    const value = theme?.colors[c.id] ?? c.defaults?.[mode]
    return typeof value === 'string' ? `--vscode-${c.id.replace(/\./g, '-')}:${value.startsWith('#') ? value : color({ id: value })};` : ''
  }).join('')
  colors.textContent = own.length ? `:root{${rules('dark')}}:root.light,:root[data-theme=light]{${rules('light')}}` : ''
}
