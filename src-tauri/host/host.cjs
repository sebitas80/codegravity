// Runs one VS Code extension. The app starts it with Node, one process for each extension, and
// talks to it through stdin and stdout: JSON messages preceded by "Content-Length", like a
// language server's. What the extension gets from require('vscode') is defined here.
'use strict'
const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const fsp = require('fs/promises')
const http = require('http')
const Module = require('module')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

// ───────────────────────────── Messages with the app ─────────────────────────────

const write = process.stdout.write.bind(process.stdout)
// The extension's own output must not get mixed with the messages.
process.stdout.write = process.stderr.write.bind(process.stderr)
const send = message => { const body = Buffer.from(JSON.stringify(message)); write(`Content-Length: ${body.length}\r\n\r\n`); write(body) }

let seq = 0
const waiting = new Map()
const tell = (method, params = {}) => send({ jsonrpc: '2.0', method, params })
const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); send({ jsonrpc: '2.0', id, method, params }) })
/** What the app may ask for or tell. */
const handlers = {}

async function receive(message) {
  if (!message.method) {
    const { resolve, reject } = waiting.get(message.id) ?? {}
    waiting.delete(message.id)
    if (message.error) reject?.(new Error(message.error.message))
    else resolve?.(message.result ?? undefined)
    return
  }
  try {
    const result = await handlers[message.method]?.(message.params)
    if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, result: result ?? null })
  } catch (err) {
    log(`${message.method}: ${err?.stack ?? err}`)
    if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: String(err?.message ?? err) } })
  }
}

let input = Buffer.alloc(0)
const chunks = []
let pending = 0
process.stdin.on('data', chunk => {
  chunks.push(chunk)
  pending += chunk.length
  if (need > input.length + pending) return
  input = Buffer.concat([input, ...chunks.splice(0)])
  pending = 0
  for (;;) {
    const head = input.indexOf('\r\n\r\n')
    if (head < 0) { need = 0; return }
    const length = Number(/content-length: *(\d+)/i.exec(input.subarray(0, head).toString())?.[1])
    need = head + 4 + length
    if (input.length < need) return
    const body = input.subarray(head + 4, need).toString()
    input = input.subarray(need)
    need = 0
    void receive(JSON.parse(body))
  }
})
let need = 0
process.stdin.on('end', async () => { await handlers['stop']?.(); process.exit() })

let logFile = null
function log(text) {
  try { if (logFile) fs.appendFileSync(logFile, `${new Date().toISOString()} ${text}\n`) } catch { /* the log is only a help */ }
}
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[level] = (...args) => log(`[${level}] ${args.map(a => a instanceof Error ? a.stack : typeof a === 'string' ? a : safeJson(a)).join(' ')}`)
function safeJson(value) { try { return JSON.stringify(value) } catch { return String(value) } }
process.on('uncaughtException', err => log(`uncaught: ${err?.stack ?? err}`))
process.on('unhandledRejection', err => log(`unhandled: ${err?.stack ?? err}`))

/** JSON that keeps binary data. The same source runs here and inside the web pages. */
function codec() {
  const TYPES = { ArrayBuffer, Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array }
  const toText = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s) }
  const fromText = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))
  return {
    encode: value => JSON.stringify(value, function (key, after) {
      const v = this[key]
      if (v instanceof ArrayBuffer) return { $bytes: toText(new Uint8Array(v)), $type: 'ArrayBuffer' }
      if (ArrayBuffer.isView(v)) return { $bytes: toText(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)), $type: TYPES[v.constructor.name] ? v.constructor.name : 'Uint8Array' }
      return after
    }) ?? 'null',
    decode: text => JSON.parse(text, (key, v) => {
      if (!v || typeof v !== 'object' || typeof v.$bytes !== 'string') return v
      const bytes = fromText(v.$bytes)
      return v.$type === 'ArrayBuffer' ? bytes.buffer : v.$type === 'Uint8Array' ? bytes : new TYPES[v.$type](bytes.buffer)
    })
  }
}
const { encode, decode } = codec()

// ───────────────────────────── Basic classes ─────────────────────────────

class Disposable {
  constructor(callOnDispose) { this._call = callOnDispose }
  static from(...items) { return new Disposable(() => items.forEach(i => i?.dispose?.())) }
  dispose() { const call = this._call; this._call = undefined; call?.() }
}
if (Symbol.dispose) Disposable.prototype[Symbol.dispose] = function () { this.dispose() }

class EventEmitter {
  constructor() {
    this._listeners = new Set()
    this.event = (listener, thisArg, disposables) => {
      const item = { run: thisArg ? listener.bind(thisArg) : listener }
      this._listeners.add(item)
      const disposable = new Disposable(() => this._listeners.delete(item))
      if (Array.isArray(disposables)) disposables.push(disposable)
      return disposable
    }
  }
  fire(event) { for (const { run } of [...this._listeners]) try { const r = run(event); r?.catch?.(err => log(err?.stack ?? err)) } catch (err) { log(err?.stack ?? err) } }
  dispose() { this._listeners.clear() }
}
const never = () => new Disposable()

class CancellationTokenSource {
  constructor(parent) {
    const emitter = new EventEmitter()
    this._emitter = emitter
    this.token = { isCancellationRequested: false, onCancellationRequested: emitter.event }
    parent?.onCancellationRequested?.(() => this.cancel())
  }
  cancel() { if (this.token.isCancellationRequested) return; this.token.isCancellationRequested = true; this._emitter.fire() }
  dispose() { this._emitter.dispose() }
}
const noToken = () => new CancellationTokenSource().token

const encodePart = (text, keepSlash) => encodeURIComponent(text).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(keepSlash ? /%2F/g : /$^/, '/')
class Uri {
  constructor(scheme, authority, uriPath, query, fragment) {
    this.scheme = scheme || 'file'; this.authority = authority || ''; this.path = uriPath || ''; this.query = query || ''; this.fragment = fragment || ''
    if ((this.scheme === 'file' || this.authority) && this.path && !this.path.startsWith('/')) this.path = '/' + this.path
  }
  static parse(value) {
    const m = /^(?:([^:/?#]+):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?/s.exec(String(value))
    const plain = s => { try { return decodeURIComponent(s ?? '') } catch { return s ?? '' } }
    return new Uri(m[1], plain(m[2]), plain(m[3]), plain(m[4]), plain(m[5]))
  }
  static file(file) {
    let p = process.platform === 'win32' ? file.replace(/\\/g, '/') : file
    let authority = ''
    if (p.startsWith('//')) { const end = p.indexOf('/', 2); authority = end < 0 ? p.slice(2) : p.slice(2, end); p = end < 0 ? '/' : p.slice(end) }
    return new Uri('file', authority, p)
  }
  static from(c) { return new Uri(c.scheme, c.authority, c.path, c.query, c.fragment) }
  static joinPath(uri, ...parts) { return uri.with({ path: path.posix.join(uri.path || '/', ...parts.map(p => p.replace(/\\/g, '/'))) }) }
  static revive(c) { return c instanceof Uri || !c ? c : Uri.from(c) }
  static isUri(v) { return v instanceof Uri || !!(v && typeof v === 'object' && typeof v.scheme === 'string' && typeof v.path === 'string' && typeof v.with === 'function') }
  get fsPath() {
    let p = this.authority && this.path.length > 1 && this.scheme === 'file' ? `//${this.authority}${this.path}` : this.path
    if (/^\/[A-Za-z]:/.test(p)) p = p[1].toLowerCase() + p.slice(2)
    return process.platform === 'win32' ? p.replace(/\//g, '\\') : p
  }
  with(change) {
    const pick = (key) => change[key] === undefined ? this[key] : change[key] ?? ''
    return new Uri(pick('scheme'), pick('authority'), pick('path'), pick('query'), pick('fragment'))
  }
  toString(skipEncoding) {
    const enc = skipEncoding ? s => s : encodePart
    const web = this.scheme === 'http' || this.scheme === 'https'
    let p = this.path
    if (/^\/[A-Z]:/.test(p)) p = '/' + p[1].toLowerCase() + p.slice(2)
    return `${this.scheme}:${this.authority || this.scheme === 'file' ? '//' : ''}${web ? this.authority : enc(this.authority)}${enc(p, true)}${this.query ? '?' + enc(this.query) : ''}${this.fragment ? '#' + enc(this.fragment) : ''}`
  }
  toJSON() { return { $mid: 1, fsPath: this.fsPath, external: this.toString(), path: this.path, scheme: this.scheme, authority: this.authority || undefined, query: this.query || undefined, fragment: this.fragment || undefined } }
}

class Position {
  constructor(line, character) { this.line = line; this.character = character }
  compareTo(o) { return this.line - o.line || this.character - o.character }
  isBefore(o) { return this.compareTo(o) < 0 }
  isBeforeOrEqual(o) { return this.compareTo(o) <= 0 }
  isAfter(o) { return this.compareTo(o) > 0 }
  isAfterOrEqual(o) { return this.compareTo(o) >= 0 }
  isEqual(o) { return this.compareTo(o) === 0 }
  translate(a = 0, b = 0) { return typeof a === 'object' ? new Position(this.line + (a.lineDelta ?? 0), this.character + (a.characterDelta ?? 0)) : new Position(this.line + a, this.character + b) }
  with(a = this.line, b = this.character) { return typeof a === 'object' ? new Position(a.line ?? this.line, a.character ?? this.character) : new Position(a, b) }
}
class Range {
  constructor(a, b, c, d) {
    let start = typeof a === 'number' ? new Position(a, b) : a, end = typeof a === 'number' ? new Position(c, d) : b
    if (start.compareTo(end) > 0) [start, end] = [end, start]
    this.start = start; this.end = end
  }
  get isEmpty() { return this.start.isEqual(this.end) }
  get isSingleLine() { return this.start.line === this.end.line }
  contains(o) { return o.start ? this.contains(o.start) && this.contains(o.end) : this.start.isBeforeOrEqual(o) && this.end.isAfterOrEqual(o) }
  isEqual(o) { return this.start.isEqual(o.start) && this.end.isEqual(o.end) }
  intersection(o) { const s = this.start.isAfter(o.start) ? this.start : o.start, e = this.end.isBefore(o.end) ? this.end : o.end; return s.isAfter(e) ? undefined : new Range(s, e) }
  union(o) { return new Range(this.start.isBefore(o.start) ? this.start : o.start, this.end.isAfter(o.end) ? this.end : o.end) }
  with(a = this.start, b = this.end) { return a instanceof Position ? new Range(a, b) : new Range(a.start ?? this.start, a.end ?? this.end) }
}
class Selection extends Range {
  constructor(a, b, c, d) {
    const anchor = typeof a === 'number' ? new Position(a, b) : a, active = typeof a === 'number' ? new Position(c, d) : b
    super(anchor, active)
    this.anchor = anchor; this.active = active
  }
  get isReversed() { return this.anchor.isAfter(this.active) }
}
const toRange = r => new Range(r.start.line, r.start.character, r.end.line, r.end.character)

class FileSystemError extends Error {
  constructor(message, code = 'Unknown') { super(String(message?.fsPath ?? message ?? code)); this.code = code; this.name = `${code} (FileSystemError)` }
}
for (const code of ['FileNotFound', 'FileExists', 'FileNotADirectory', 'FileIsADirectory', 'NoPermissions', 'Unavailable']) FileSystemError[code] = message => new FileSystemError(message, code)
const FS_CODES = { ENOENT: 'FileNotFound', EEXIST: 'FileExists', ENOTDIR: 'FileNotADirectory', EISDIR: 'FileIsADirectory', EPERM: 'NoPermissions', EACCES: 'NoPermissions' }

class TextEdit {
  constructor(range, newText) { this.range = range; this.newText = newText }
  static replace(range, text) { return new TextEdit(range, text) }
  static insert(at, text) { return new TextEdit(new Range(at, at), text) }
  static delete(range) { return new TextEdit(range, '') }
  static setEndOfLine() { return new TextEdit(new Range(0, 0, 0, 0), '') }
}
class WorkspaceEdit {
  constructor() { this._steps = [] }
  get size() { return this._steps.length }
  replace(uri, range, text) { this._steps.push({ uri, edits: [new TextEdit(range, text)] }) }
  insert(uri, at, text) { this.replace(uri, new Range(at, at), text) }
  delete(uri, range) { this.replace(uri, range, '') }
  set(uri, edits) { this._steps = this._steps.filter(s => !s.edits || s.uri.toString() !== uri.toString()); if (edits?.length) this._steps.push({ uri, edits: edits.map(e => Array.isArray(e) ? e[0] : e).filter(e => e.range) }) }
  get(uri) { return this._steps.filter(s => s.edits && s.uri.toString() === uri.toString()).flatMap(s => s.edits) }
  has(uri) { return this.get(uri).length > 0 }
  entries() { return [...new Map(this._steps.filter(s => s.edits).map(s => [s.uri.toString(), s.uri])).values()].map(uri => [uri, this.get(uri)]) }
  createFile(uri, options) { this._steps.push({ create: uri, options }) }
  deleteFile(uri, options) { this._steps.push({ remove: uri, options }) }
  renameFile(from, to, options) { this._steps.push({ from, to, options }) }
}
class MarkdownString {
  constructor(value = '', supportThemeIcons) { this.value = value; this.supportThemeIcons = supportThemeIcons }
  appendText(t) { this.value += t.replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&'); return this }
  appendMarkdown(t) { this.value += t; return this }
  appendCodeblock(t, language = '') { this.value += `\n\`\`\`${language}\n${t}\n\`\`\`\n`; return this }
}
class SnippetString {
  constructor(value = '') { this.value = value }
  appendText(t) { this.value += t.replace(/[$}\\]/g, '\\$&'); return this }
  appendTabstop(n = 0) { this.value += `$${n}`; return this }
  appendPlaceholder(t, n = 1) { this.value += `\${${n}:${t}}`; return this }
}
class ThemeIcon { constructor(id, color) { this.id = id; this.color = color } }
ThemeIcon.File = new ThemeIcon('file'); ThemeIcon.Folder = new ThemeIcon('folder')
class RelativePattern { constructor(base, pattern) { this.baseUri = typeof base === 'string' ? Uri.file(base) : base.uri ?? base; this.pattern = pattern } get base() { return this.baseUri.fsPath } }

/** Classes that only hold what they are given. */
const holder = (...fields) => class { constructor(...args) { fields.forEach((f, i) => { this[f] = args[i] }) } }
const kinds = (...names) => { const make = value => ({ value, append: p => make(value ? `${value}.${p}` : p), contains: o => o.value === value || o.value.startsWith(value + '.'), intersects: o => o.value.startsWith(value) || value.startsWith(o.value) }); const base = { Empty: make('') }; for (const [name, value] of names) base[name] = make(value); return base }
const list = (...names) => Object.fromEntries(names.flatMap((n, i) => [[n, i], [i, n]]))

const plainClasses = {
  Location: class { constructor(uri, at) { this.uri = uri; this.range = at instanceof Position ? new Range(at, at) : at } },
  Diagnostic: class { constructor(range, message, severity = 0) { this.range = range; this.message = message; this.severity = severity } },
  DiagnosticRelatedInformation: holder('location', 'message'),
  ThemeColor: holder('id'), CodeLens: holder('range', 'command'), CodeAction: holder('title', 'kind'), Hover: class { constructor(contents, range) { this.contents = [contents].flat(); this.range = range } },
  CompletionItem: holder('label', 'kind'), CompletionList: class { constructor(items = [], isIncomplete) { this.items = items; this.isIncomplete = isIncomplete } },
  DocumentLink: holder('range', 'target'), FoldingRange: holder('start', 'end', 'kind'), InlayHint: holder('position', 'label', 'kind'), InlineCompletionItem: holder('insertText', 'range', 'command'), InlineCompletionList: holder('items'),
  SymbolInformation: holder('name', 'kind', 'containerName', 'location'), DocumentSymbol: holder('name', 'detail', 'kind', 'range', 'selectionRange'), SignatureHelp: holder(), SignatureInformation: holder('label', 'documentation'), ParameterInformation: holder('label', 'documentation'),
  TreeItem: class { constructor(label, state = 0) { if (Uri.isUri(label)) this.resourceUri = label; else this.label = label; this.collapsibleState = state } },
  TabInputText: holder('uri'), TabInputTextDiff: holder('original', 'modified'), TabInputCustom: holder('uri', 'viewType'), TabInputWebview: holder('viewType'), TabInputNotebook: holder('uri', 'notebookType'), TabInputNotebookDiff: holder('original', 'modified', 'notebookType'), TabInputTerminal: holder(),
  NotebookCellData: holder('kind', 'value', 'languageId'), NotebookData: holder('cells'), NotebookRange: holder('start', 'end'), NotebookEdit: class { static replaceCells() { return {} } static insertCells() { return {} } static deleteCells() { return {} } static updateCellMetadata() { return {} } },
  NotebookCellOutput: holder('items', 'metadata'), NotebookCellOutputItem: class { constructor(data, mime) { this.data = data; this.mime = mime } static text(v, mime = 'text/plain') { return new this(Buffer.from(v), mime) } static json(v, mime = 'application/json') { return new this(Buffer.from(JSON.stringify(v)), mime) } static error(v) { return new this(Buffer.from(String(v)), 'application/vnd.code.notebook.error') } static stdout(v) { return this.text(v) } static stderr(v) { return this.text(v) } },
  Task: holder('definition', 'scope', 'name', 'source', 'execution'), ShellExecution: holder('commandLine', 'args'), ProcessExecution: holder('process', 'args'), CustomExecution: holder('callback'),
  DataTransferItem: holder('value'), DataTransfer: Map, SemanticTokensLegend: holder('tokenTypes', 'tokenModifiers'), DebugAdapterExecutable: holder('command', 'args'), QuickInputButtons: { Back: {} },
  LanguageModelTextPart: holder('value'), LanguageModelToolCallPart: holder('callId', 'name', 'input'), LanguageModelToolResultPart: holder('callId', 'content'), LanguageModelToolResult: holder('content'), LanguageModelChatMessage: class { static User(content) { return { role: 1, content } } static Assistant(content) { return { role: 2, content } } }
}
const enums = {
  FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 }, FilePermission: { Readonly: 1 }, FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
  ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9 }, EndOfLine: { LF: 1, CRLF: 2 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 }, DiagnosticSeverity: list('Error', 'Warning', 'Information', 'Hint'), DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 }, ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 }, ExtensionMode: { Production: 1, Development: 2, Test: 3 }, ExtensionKind: { UI: 1, Workspace: 2 }, UIKind: { Desktop: 1, Web: 2 },
  LogLevel: list('Off', 'Trace', 'Debug', 'Info', 'Warning', 'Error'), ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 }, TextEditorRevealType: list('Default', 'InCenter', 'InCenterIfOutsideViewport', 'AtTop'),
  TextEditorSelectionChangeKind: { Keyboard: 1, Mouse: 2, Command: 3 }, TextDocumentChangeReason: { Undo: 1, Redo: 2 }, TextDocumentSaveReason: { Manual: 1, AfterDelay: 2, FocusOut: 3 }, TextEditorCursorStyle: { Line: 1, Block: 2, Underline: 3 }, TextEditorLineNumbersStyle: { Off: 0, On: 1, Relative: 2 }, DecorationRangeBehavior: list('OpenOpen', 'ClosedClosed', 'OpenClosed', 'ClosedOpen'), OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
  TreeItemCollapsibleState: list('None', 'Collapsed', 'Expanded'), TreeItemCheckboxState: { Unchecked: 0, Checked: 1 }, QuickPickItemKind: { Separator: -1, Default: 0 }, TerminalLocation: { Panel: 1, Editor: 2 }, TerminalExitReason: { Unknown: 0, Shutdown: 1, Process: 2, User: 3, Extension: 4 },
  CommentMode: list('Editing', 'Preview'), CommentThreadCollapsibleState: list('Collapsed', 'Expanded'), CommentThreadState: list('Unresolved', 'Resolved'), NotebookCellKind: { Markup: 1, Code: 2 }, NotebookEditorRevealType: list('Default', 'InCenter', 'InCenterIfOutsideViewport', 'AtTop'), InputBoxValidationSeverity: { Info: 1, Warning: 2, Error: 3 },
  CompletionItemKind: list('Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'), CompletionItemTag: { Deprecated: 1 }, CompletionTriggerKind: list('Invoke', 'TriggerCharacter', 'TriggerForIncompleteCompletions'), InlineCompletionTriggerKind: list('Invoke', 'Automatic'), CodeActionTriggerKind: { Invoke: 1, Automatic: 2 },
  SymbolKind: list('File', 'Module', 'Namespace', 'Package', 'Class', 'Method', 'Property', 'Field', 'Constructor', 'Enum', 'Interface', 'Function', 'Variable', 'Constant', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Key', 'Null', 'EnumMember', 'Struct', 'Event', 'Operator', 'TypeParameter'), InlayHintKind: { Type: 1, Parameter: 2 }, IndentAction: list('None', 'Indent', 'IndentOutdent', 'Outdent'), DocumentHighlightKind: list('Text', 'Read', 'Write'),
  TaskScope: { Global: 1, Workspace: 2 }, TaskRevealKind: { Always: 1, Silent: 2, Never: 3 }, TaskPanelKind: { Shared: 1, Dedicated: 2, New: 3 }, LanguageModelChatMessageRole: { User: 1, Assistant: 2 }, ChatSessionStatus: list('Failed', 'Completed', 'InProgress', 'NeedsInput'),
  CodeActionKind: kinds(['QuickFix', 'quickfix'], ['Refactor', 'refactor'], ['RefactorExtract', 'refactor.extract'], ['RefactorInline', 'refactor.inline'], ['RefactorRewrite', 'refactor.rewrite'], ['Source', 'source'], ['SourceOrganizeImports', 'source.organizeImports'], ['SourceFixAll', 'source.fixAll'], ['Notebook', 'notebook'])
}

// ───────────────────────────── State ─────────────────────────────

let init, manifest, extension, dataDir, settingsFile
let userSettings = {}, saved = { global: {}, workspace: {} }
const file = name => path.join(dataDir, name)
const readJson = async (name, fallback) => { try { return JSON.parse(await fsp.readFile(name, 'utf8')) } catch { return fallback } }

/** Saves one after another, and only the last state if several come together. */
const saving = new Map()
function saveJson(name, value) {
  const again = saving.get(name)
  if (again) { again.value = value; again.dirty = true; return again.done }
  const job = { value, dirty: true }
  saving.set(name, job)
  job.done = (async () => {
    while (job.dirty) {
      job.dirty = false
      await fsp.mkdir(path.dirname(name), { recursive: true })
      await fsp.writeFile(name + '.tmp', JSON.stringify(job.value, null, 2))
      await fsp.rename(name + '.tmp', name)
    }
  })().finally(() => saving.delete(name))
  return job.done
}

const memento = (values, save) => ({
  keys: () => Object.keys(values),
  get: (key, fallback) => values[key] === undefined ? fallback : structuredClone(values[key]),
  update: (key, value) => { if (value === undefined) delete values[key]; else values[key] = JSON.parse(JSON.stringify(value)); return save() },
  setKeysForSync() {}
})

// ───────────────────────────── Documents ─────────────────────────────

const ev = Object.fromEntries(['openDoc', 'closeDoc', 'changeDoc', 'saveDoc', 'activeEditor', 'visibleEditors', 'selection', 'windowState', 'configuration', 'folders', 'openTerminal', 'closeTerminal', 'activeTerminal', 'theme', 'tabs', 'tabGroups', 'createFiles', 'deleteFiles', 'renameFiles', 'diagnostics'].map(name => [name, new EventEmitter()]))
const samePath = p => process.platform === 'win32' ? p.toLowerCase() : p
const docKey = uri => uri.scheme === 'file' ? 'file:' + samePath(uri.fsPath) : uri.toString()
/** Every document the extension has seen; `shown` are the ones open in the editor. */
const docs = new Map()

class TextDocument {
  constructor(uri, text, languageId) { this.uri = uri; this.languageId = languageId ?? 'plaintext'; this.version = 1; this.isDirty = false; this.isClosed = false; this.shown = false; this.encoding = 'utf8'; this._set(text) }
  _set(text) { this._text = text; this._lines = undefined }
  get lines() { return this._lines ??= this._text.split(/\r\n|\r|\n/) }
  get _starts() { if (this._startsOf !== this._text) { this._startsOf = this._text; this._offsets = [0]; for (const m of this._text.matchAll(/\r\n|\r|\n/g)) this._offsets.push(m.index + m[0].length) } return this._offsets }
  get fileName() { return this.uri.fsPath }
  get isUntitled() { return this.uri.scheme === 'untitled' }
  get eol() { return this._text.includes('\r\n') ? 2 : 1 }
  get lineCount() { return this.lines.length }
  getText(range) { if (!range) return this._text; const r = this.validateRange(range); return this._text.slice(this.offsetAt(r.start), this.offsetAt(r.end)) }
  lineAt(at) {
    const n = typeof at === 'number' ? at : at.line, text = this.lines[n]
    if (text === undefined) throw new Error('Illegal value for `line`')
    const first = text.search(/\S/)
    return { lineNumber: n, text, range: new Range(n, 0, n, text.length), rangeIncludingLineBreak: n + 1 < this.lineCount ? new Range(n, 0, n + 1, 0) : new Range(n, 0, n, text.length), firstNonWhitespaceCharacterIndex: first < 0 ? text.length : first, isEmptyOrWhitespace: first < 0 }
  }
  offsetAt(p) { const at = this.validatePosition(p); return this._starts[at.line] + at.character }
  positionAt(offset) { const s = this._starts; let line = 0, high = s.length - 1; while (line < high) { const mid = (line + high + 1) >> 1; if (s[mid] <= offset) line = mid; else high = mid - 1 } return new Position(line, Math.max(0, Math.min(offset - s[line], this.lines[line].length))) }
  validatePosition(p) { const line = Math.max(0, Math.min(p.line, this.lineCount - 1)); return p.line > line ? new Position(line, this.lines[line].length) : new Position(line, Math.max(0, Math.min(p.character, this.lines[line].length))) }
  validateRange(r) { return new Range(this.validatePosition(r.start), this.validatePosition(r.end)) }
  getWordRangeAtPosition(p, regex = /[\w$À-￿]+/g) {
    const flags = regex.flags.includes('g') ? regex.flags : regex.flags + 'g'
    for (const m of (this.lines[p.line] ?? '').matchAll(new RegExp(regex.source, flags))) if (m[0] && m.index <= p.character && m.index + m[0].length >= p.character) return new Range(p.line, m.index, p.line, m.index + m[0].length)
  }
  async save() {
    if (this.shown) return call('document/save', { path: this.uri.fsPath })
    await workspace.fs.writeFile(this.uri, Buffer.from(this._text))
    this.isDirty = false
    return true
  }
}

class TextEditor {
  constructor(document) { this.document = document; this._selections = [new Selection(0, 0, 0, 0)]; this.viewColumn = 1; this.options = { tabSize: 2, insertSpaces: true } }
  get selections() { return this._selections }
  set selections(v) { this._selections = v; this.revealRange(v[0], 0, true) }
  get selection() { return this._selections[0] }
  set selection(v) { this.selections = [v] }
  get visibleRanges() { return [new Range(0, 0, this.document.lineCount - 1, 0)] }
  async edit(callback) {
    const edits = []
    callback({ replace: (at, text) => edits.push(new TextEdit(at instanceof Position ? new Range(at, at) : at, text)), insert: (at, text) => edits.push(TextEdit.insert(at, text)), delete: range => edits.push(TextEdit.delete(range)), setEndOfLine() {} })
    await setText(this.document, applyEdits(this.document, edits))
    return true
  }
  insertSnippet(snippet, at) { const text = snippet.value.replace(/\$\{\d+:([^}]*)\}|\$\d+|\$\{\d+\}/g, '$1'); return this.edit(b => b.replace(at ?? this.selection, text)) }
  setDecorations() {}
  revealRange(range, _type, select = false) { tell('editor/reveal', { path: this.document.uri.fsPath, range, select }) }
  show() { void window.showTextDocument(this.document) }
  hide() {}
}

let editor
const editors = () => editor ? [editor] : []
const applyEdits = (doc, edits) => [...edits].map(e => ({ from: doc.offsetAt(e.range.start), to: doc.offsetAt(e.range.end), text: e.newText })).sort((a, b) => b.from - a.from || b.to - a.to).reduce((text, e) => text.slice(0, e.from) + e.text + text.slice(e.to), doc.getText())
async function setText(doc, text) {
  if (doc.shown) { changed(doc, text, true); await call('document/set', { path: doc.uri.fsPath, text }) }
  else if (doc.isUntitled) changed(doc, text, true)
  else { await workspace.fs.writeFile(doc.uri, Buffer.from(text)); changed(doc, text, false) }
}
function changed(doc, text, dirty) {
  const wasDirty = doc.isDirty
  doc.isDirty = dirty
  if (doc._text === text) { if (wasDirty !== dirty) ev.changeDoc.fire({ document: doc, contentChanges: [] }); return }
  const old = doc._text
  let start = 0, end = 0
  while (start < old.length && old[start] === text[start]) start++
  while (end < old.length - start && end < text.length - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++
  const range = new Range(doc.positionAt(start), doc.positionAt(old.length - end))
  doc._set(text); doc.version++
  ev.changeDoc.fire({ document: doc, contentChanges: [{ range, rangeOffset: start, rangeLength: old.length - end - start, text: text.slice(start, text.length - end) }] })
}
async function openDocument(uri) {
  const known = docs.get(docKey(uri))
  if (known && (known.shown || uri.scheme === 'untitled')) return known
  const provider = contentProviders.get(uri.scheme)
  const text = provider ? await provider.provideTextDocumentContent(uri, noToken()) ?? '' : Buffer.from(await workspace.fs.readFile(uri)).toString('utf8').replace(/^﻿/, '')
  if (known) { changed(known, text, false); return known }
  const doc = new TextDocument(uri, text, languageOf(uri.path))
  docs.set(docKey(uri), doc)
  ev.openDoc.fire(doc)
  return doc
}
const LANGUAGES = { js: 'javascript', cjs: 'javascript', mjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact', py: 'python', rs: 'rust', go: 'go', md: 'markdown', json: 'json', jsonc: 'jsonc', html: 'html', css: 'css', scss: 'scss', less: 'less', java: 'java', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', rb: 'ruby', sh: 'shellscript', ps1: 'powershell', yml: 'yaml', yaml: 'yaml', xml: 'xml', sql: 'sql', lua: 'lua', swift: 'swift', kt: 'kotlin', toml: 'toml', vue: 'vue' }
const languageOf = name => LANGUAGES[name.split('.').pop().toLowerCase()] ?? 'plaintext'

handlers['documents'] = ({ documents, active }) => {
  const seen = new Set()
  for (const d of documents) {
    const uri = Uri.file(d.path), key = docKey(uri)
    seen.add(key)
    let doc = docs.get(key)
    if (!doc) { doc = new TextDocument(uri, d.text ?? '', languageOf(d.path)); docs.set(key, doc) }
    const isNew = !doc.shown
    doc.shown = true; doc.isClosed = false
    const wasDirty = doc.isDirty
    if (d.text !== undefined) changed(doc, d.text, d.dirty)
    else doc.isDirty = d.dirty
    if (isNew) ev.openDoc.fire(doc)
    else if (wasDirty && !doc.isDirty) ev.saveDoc.fire(doc)
  }
  for (const [key, doc] of docs) if (doc.shown && !seen.has(key)) { doc.shown = false; doc.isClosed = true; docs.delete(key); ev.closeDoc.fire(doc) }
  const doc = active && docs.get(docKey(Uri.file(active)))
  if (editor?.document !== (doc || undefined)) {
    editor = doc ? new TextEditor(doc) : undefined
    ev.activeEditor.fire(editor); ev.visibleEditors.fire(editors())
  }
}
handlers['selection'] = ({ path: p, selections }) => {
  if (!editor || docKey(Uri.file(p)) !== docKey(editor.document.uri)) return
  editor._selections = selections.map(s => new Selection(s.anchor.line, s.anchor.character, s.active.line, s.active.character))
  ev.selection.fire({ textEditor: editor, selections: editor.selections, kind: 2 })
}

let tabList = []
handlers['tabs'] = ({ tabs }) => {
  const before = new Map(tabList.map(t => [t.key, t])), group = tabGroups.activeTabGroup
  tabList = tabs.map(t => {
    const old = before.get(t.key)
    before.delete(t.key)
    const diff = diffs.get(t.key)
    const input = diff ? new plainClasses.TabInputTextDiff(diff.left, diff.right) : t.viewType ? new plainClasses.TabInputWebview('mainThreadWebview-' + t.viewType) : t.kind === 'text' ? new plainClasses.TabInputText(Uri.file(t.path)) : undefined
    return Object.assign(old ?? { key: t.key, input, group }, { label: t.label, isActive: t.active, isDirty: t.dirty, isPinned: false, isPreview: false })
  })
  const known = new Set(group.tabs)
  group.tabs = tabList; group.activeTab = tabList.find(t => t.isActive)
  for (const key of before.keys()) diffs.delete(key)
  ev.tabs.fire({ opened: tabList.filter(t => !known.has(t)), closed: [...before.values()], changed: tabList.filter(t => known.has(t)) })
}
const tabGroups = {
  activeTabGroup: { isActive: true, viewColumn: 1, tabs: [], activeTab: undefined },
  get all() { return [this.activeTabGroup] },
  onDidChangeTabs: ev.tabs.event, onDidChangeTabGroups: ev.tabGroups.event,
  close: async tabs => { await call('tabs/close', { keys: [tabs].flat().flatMap(t => t.tabs ?? t).map(t => t.key) }); return true }
}

// ───────────────────────────── Files ─────────────────────────────

const contentProviders = new Map(), fileProviders = new Map()
/** The path as the app writes it: its tabs are found by exact path. */
const realPath = uri => uri.fsPath.replace(/^[a-z]:/, d => d.toUpperCase())
const onDisk = operation => async (uri, ...rest) => {
  if (uri.scheme !== 'file') {
    const provider = fileProviders.get(uri.scheme)
    if (!provider) throw FileSystemError.Unavailable(uri)
    return operation.other(provider, uri, ...rest)
  }
  try { return await operation.disk(uri.fsPath, ...rest) } catch (err) { throw new FileSystemError(err.message, FS_CODES[err.code]) }
}
const typeOf = s => s.isDirectory() ? 2 : s.isSymbolicLink() ? 64 : s.isFile() ? 1 : 0
const vscodeFs = {
  stat: onDisk({ other: (p, u) => p.stat(u), disk: async f => { const s = await fsp.stat(f); return { type: typeOf(s), ctime: s.birthtimeMs, mtime: s.mtimeMs, size: s.size } } }),
  readFile: onDisk({ other: (p, u) => p.readFile(u), disk: async f => new Uint8Array(await fsp.readFile(f)) }),
  writeFile: onDisk({ other: (p, u, data) => p.writeFile(u, data, { create: true, overwrite: true }), disk: async (f, data) => { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, data); tell('files/changed') } }),
  readDirectory: onDisk({ other: (p, u) => p.readDirectory(u), disk: async f => (await fsp.readdir(f, { withFileTypes: true })).map(e => [e.name, typeOf(e)]) }),
  createDirectory: onDisk({ other: (p, u) => p.createDirectory(u), disk: async f => { await fsp.mkdir(f, { recursive: true }) } }),
  delete: onDisk({ other: (p, u, o) => p.delete(u, { recursive: false, ...o }), disk: async (f, o) => { if (o?.useTrash) await call('files/trash', { path: f }); else await fsp.rm(f, { recursive: !!o?.recursive }); tell('files/changed') } }),
  rename: onDisk({ other: (p, u, to, o) => p.rename(u, to, { overwrite: false, ...o }), disk: async (f, to, o) => { if (!o?.overwrite && fs.existsSync(to.fsPath)) throw Object.assign(new Error('exists'), { code: 'EEXIST' }); await fsp.rename(f, to.fsPath); tell('files/changed') } }),
  copy: onDisk({ other: async (p, u, to) => vscodeFs.writeFile(to, await p.readFile(u)), disk: async (f, to, o) => { await fsp.cp(f, to.fsPath, { recursive: true, force: !!o?.overwrite, errorOnExist: !o?.overwrite }); tell('files/changed') } }),
  isWritableFileSystem: scheme => scheme === 'file' || fileProviders.has(scheme) || undefined
}

/** Turns a glob into a regular expression over a path with "/". */
function glob(pattern) {
  let out = '', depth = 0
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*') {
      if (pattern[i + 1] === '*') { i++; if (pattern[i + 1] === '/') { i++; out += '(?:.*/)?' } else out += '.*' }
      else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else if (c === '{') { depth++; out += '(?:' }
    else if (c === '}' && depth) { depth--; out += ')' }
    else if (c === ',' && depth) out += '|'
    else if (c === '[') { const end = pattern.indexOf(']', i + 1); if (end < 0) out += '\\['; else { out += '[' + pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = end } }
    else out += c.replace(/[\\^$.|+()]/g, '\\$&')
  }
  return new RegExp(`^${out}$`, process.platform === 'win32' ? 'i' : '')
}
const root = () => workspace.workspaceFolders?.[0]?.uri.fsPath
const patternOf = p => typeof p === 'string' ? { base: root(), test: glob(p) } : { base: p.baseUri.fsPath, test: glob(p.pattern) }

async function findFiles(include, exclude, max = Infinity, token) {
  const { base, test } = patternOf(include), found = []
  if (!base) return found
  const skip = exclude && patternOf(exclude).test
  const queue = ['']
  while (queue.length && found.length < max && !token?.isCancellationRequested) {
    const dir = queue.shift()
    for (const entry of await fsp.readdir(path.join(base, dir), { withFileTypes: true }).catch(() => [])) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (/^(\.git|\.hg|\.svn)$/.test(entry.name) || (exclude !== null && entry.name === 'node_modules') || skip?.test(rel) || skip?.test(rel + '/')) continue
      if (entry.isDirectory()) queue.push(rel)
      else if (test.test(rel) && found.length < max) found.push(Uri.file(path.join(base, rel)))
    }
  }
  return found
}

function createFileSystemWatcher(pattern, ignoreCreate = false, ignoreChange = false, ignoreDelete = false) {
  const { base, test } = patternOf(pattern), create = new EventEmitter(), change = new EventEmitter(), remove = new EventEmitter()
  const timers = new Map(), known = new Set()
  let watcher
  const start = () => {
    if (watcher || !base) return
    try {
      const deep = typeof pattern === 'string' || /\*\*|\//.test(pattern.pattern)
      watcher = fs.watch(base, { recursive: deep }, (_kind, name) => {
        if (!name) return
        const rel = String(name).replace(/\\/g, '/')
        if (!test.test(rel) || /(^|\/)(\.git|node_modules)\//.test(rel)) return
        clearTimeout(timers.get(rel))
        timers.set(rel, setTimeout(async () => {
          timers.delete(rel)
          const full = path.join(base, rel), stat = await fsp.stat(full).catch(() => null)
          if (!stat) { known.delete(rel); if (!ignoreDelete) remove.fire(Uri.file(full)); return }
          const isNew = !known.has(rel) && Date.now() - stat.birthtimeMs < 5000
          known.add(rel)
          if (isNew) { if (!ignoreCreate) create.fire(Uri.file(full)) } else if (!ignoreChange) change.fire(Uri.file(full))
        }, 80))
      })
      watcher.on('error', () => watcher?.close())
    } catch { /* the folder isn't there */ }
  }
  start()
  return { ignoreCreateEvents: ignoreCreate, ignoreChangeEvents: ignoreChange, ignoreDeleteEvents: ignoreDelete, onDidCreate: create.event, onDidChange: change.event, onDidDelete: remove.event, dispose() { watcher?.close(); timers.forEach(clearTimeout) } }
}

// ───────────────────────────── Settings ─────────────────────────────

const COMMON = { 'editor.fontSize': 13, 'editor.fontFamily': 'Consolas, "Courier New", monospace', 'editor.tabSize': 2, 'editor.insertSpaces': true, 'editor.wordWrap': 'off', 'editor.formatOnSave': false, 'files.exclude': { '**/.git': true }, 'files.autoSave': 'off', 'search.exclude': { '**/node_modules': true }, 'terminal.integrated.fontFamily': '', 'terminal.integrated.fontSize': 13, 'http.proxy': '', 'http.proxyStrictSSL': true, 'http.proxySupport': 'override', 'telemetry.telemetryLevel': 'off', 'window.zoomLevel': 0, 'workbench.colorTheme': '' }
let defaults = {}

function getConfiguration(section = '') {
  const prefix = section ? section + '.' : ''
  const lookup = (from, key) => {
    if (key in from) return from[key]
    // Asking for "a.b" gives an object with everything under it.
    const inner = Object.keys(from).filter(k => k.startsWith(key + '.'))
    if (!inner.length) return undefined
    const result = {}
    for (const k of inner) { const parts = k.slice(key.length + 1).split('.'); let at = result; for (const p of parts.slice(0, -1)) at = at[p] = typeof at[p] === 'object' && at[p] ? at[p] : {}; at[parts.at(-1)] = from[k] }
    return result
  }
  const value = key => { const all = { ...COMMON, ...defaults, ...userSettings }; const v = key ? lookup(all, key) : undefined; return v && typeof v === 'object' ? structuredClone(v) : v }
  const api = {
    get: (key, fallback) => value(prefix + key) ?? fallback,
    has: key => value(prefix + key) !== undefined,
    inspect: key => ({ key: prefix + key, defaultValue: lookup({ ...COMMON, ...defaults }, prefix + key), globalValue: lookup(userSettings, prefix + key), workspaceValue: undefined, workspaceFolderValue: undefined }),
    update: async (key, v) => {
      if (v === undefined) delete userSettings[prefix + key]
      else userSettings[prefix + key] = v
      await saveJson(settingsFile, userSettings)
      configurationChanged([prefix + key])
    }
  }
  const values = section ? value(section) : undefined
  return Object.freeze({ ...(values && typeof values === 'object' ? values : {}), ...api })
}
function configurationChanged(keys) {
  if (keys.length) ev.configuration.fire({ affectsConfiguration: section => keys.some(k => k === section || k.startsWith(section + '.') || section.startsWith(k + '.')) })
  tell('configuration', { values: { ...defaults, ...userSettings } })
}
function watchSettings() {
  fs.watch(dataDir, (_kind, name) => {
    if (name !== path.basename(settingsFile)) return
    setTimeout(async () => {
      const now = await readJson(settingsFile, null)
      if (!now) return
      const keys = [...new Set([...Object.keys(now), ...Object.keys(userSettings)])].filter(k => JSON.stringify(now[k]) !== JSON.stringify(userSettings[k]))
      userSettings = now
      if (keys.length) configurationChanged(keys)
    }, 100)
  }).on('error', () => {})
}

// ───────────────────────────── Web pages ─────────────────────────────

const secret = crypto.randomBytes(18).toString('hex')
const webviews = new Map()
let port, theme = { kind: 'dark', variables: {} }
const origin = () => `http://127.0.0.1:${port}`
const MIME = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', map: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain' }

/** Runs in every page before the extension's own scripts: `acquireVsCodeApi`, colours and links. */
function pageSetup(codecSource, state, theme) {
  const { encode, decode } = codecSource()
  const post = (type, value) => parent.postMessage({ codegravity: type, value }, '*')
  let taken = false
  const api = Object.freeze({
    postMessage: message => post('message', encode(message)),
    getState: () => state,
    setState: next => { state = next; post('state', encode(next)); return next }
  })
  window.acquireVsCodeApi = () => { if (taken) throw new Error('An instance of the VS Code API has already been acquired'); taken = true; return api }
  function paint(next) {
    theme = next
    const root = document.documentElement, dark = theme.kind === 'dark'
    for (const [name, value] of Object.entries(theme.variables)) root.style.setProperty(name, value)
    if (!document.body) return
    document.body.classList.remove('vscode-dark', 'vscode-light')
    document.body.classList.add(dark ? 'vscode-dark' : 'vscode-light')
    document.body.dataset.vscodeThemeKind = dark ? 'vscode-dark' : 'vscode-light'
    document.body.dataset.vscodeThemeName = document.body.dataset.vscodeThemeId = dark ? 'Default Dark Modern' : 'Default Light Modern'
  }
  paint(theme)
  // The body has to have its class before the page's scripts, which come after it, look at it.
  new MutationObserver((_, me) => { if (document.body) { me.disconnect(); paint(theme) } }).observe(document.documentElement, { childList: true })
  window.addEventListener('message', event => {
    if (event.source !== parent || !event.data?.codegravity) return
    event.stopImmediatePropagation()
    const { codegravity: type, value } = event.data
    if (type === 'theme') paint(value)
    if (type === 'focus') window.focus()
    if (type === 'message') window.dispatchEvent(new MessageEvent('message', { data: decode(value), origin: location.origin }))
  }, true)
  document.addEventListener('DOMContentLoaded', () => post('ready'))
  window.addEventListener('focus', () => post('focus', true))
  window.addEventListener('blur', () => post('focus', false))
  window.addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key) || e.key === 'Escape') post('key', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }) })
  document.addEventListener('click', event => {
    const link = event.composedPath().find(n => n.tagName === 'A' && n.href)
    const href = link?.getAttribute('href') ?? ''
    if (!link || event.defaultPrevented || href.startsWith('#') || link.hasAttribute('download')) return
    event.preventDefault()
    post('link', link.href)
  })
}
const PAGE_STYLE = 'html{scrollbar-color:var(--vscode-scrollbarSlider-background) transparent}body{overscroll-behavior-x:none;background-color:transparent;color:var(--vscode-editor-foreground);font-family:var(--vscode-font-family);font-weight:var(--vscode-font-weight);font-size:var(--vscode-font-size);margin:0;padding:0 20px}img,video{max-width:100%;max-height:100%}a,a code{color:var(--vscode-textLink-foreground)}a:hover{color:var(--vscode-textLink-activeForeground)}a:focus,input:focus,select:focus,textarea:focus{outline:1px solid -webkit-focus-ring-color;outline-offset:-1px}code{font-family:var(--vscode-editor-font-family);color:var(--vscode-textPreformat-foreground)}::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background-color:var(--vscode-scrollbarSlider-background)}'

function servePage(view) {
  const json = value => JSON.stringify(value ?? null).replace(/</g, '\\u003c')
  const start = `<style>${PAGE_STYLE}</style><script>(${pageSetup})(${codec},(${codec})().decode(${json(view.state ?? 'null')}),${json(theme)});document.currentScript.remove()</script>`
  // First in the page, so that its own security policy, which comes later, doesn't forbid it.
  const html = view.html
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, tag => tag + start)
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, tag => `${tag}<head>${start}</head>`)
  return `<!doctype html><html><head>${start}</head><body>${html}</body></html>`
}

const within = (file, folder) => { const rel = path.relative(folder, file); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) }
const server = http.createServer(async (req, res) => {
  const end = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': origin() }); res.end(body) }
  try {
    const [, key, kind, ...rest] = new URL(req.url, origin()).pathname.split('/')
    // The key keeps other pages and programs out, and the host check, sites that pretend to be this address.
    if (key !== secret || req.headers.host !== `127.0.0.1:${port}`) return end(403, 'text/plain', 'Forbidden')
    if (kind === 'page') { const view = webviews.get(rest[0]); return view ? end(200, 'text/html; charset=utf-8', servePage(view)) : end(404, 'text/plain', '') }
    const wanted = await fsp.realpath(path.normalize(decodeURIComponent(rest.join('/'))))
    const roots = [init.extensionPath, dataDir, root(), ...[...webviews.values()].flatMap(v => v.options?.localResourceRoots ?? []).map(u => u.fsPath)].filter(Boolean)
    const allowed = (await Promise.all(roots.map(r => fsp.realpath(r).catch(() => null)))).some(r => r && within(wanted, r))
    if (!allowed) return end(403, 'text/plain', 'Forbidden')
    const type = MIME[path.extname(wanted).slice(1).toLowerCase()] ?? 'application/octet-stream'
    const { size } = await fsp.stat(wanted)
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
    const from = range ? Number(range[1]) : 0, to = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    res.writeHead(range ? 206 : 200, { 'content-type': /^text|json|javascript/.test(type) ? type + '; charset=utf-8' : type, 'content-length': to - from + 1, 'accept-ranges': 'bytes', 'access-control-allow-origin': origin(), ...(range && { 'content-range': `bytes ${from}-${to}/${size}` }) })
    if (!size) return res.end()
    fs.createReadStream(wanted, { start: from, end: to }).on('error', () => res.destroy()).pipe(res)
  } catch { end(404, 'text/plain', '') }
})

let nextView = 0
function createWebview(options, state) {
  const handle = `v${++nextView}`, received = new EventEmitter()
  const view = { handle, options, state, html: '', received, version: 0 }
  webviews.set(handle, view)
  view.api = {
    get html() { return view.html },
    set html(value) { view.html = value; tell('webview/page', { handle, url: `${origin()}/${secret}/page/${handle}?${++view.version}` }) },
    get options() { return view.options ?? {} },
    set options(value) { view.options = value },
    get cspSource() { return origin() },
    asWebviewUri: uri => uri.scheme !== 'file' ? uri : new Uri('http', `127.0.0.1:${port}`, `/${secret}/file/${uri.fsPath.replace(/\\/g, '/')}`, uri.query, uri.fragment),
    onDidReceiveMessage: received.event,
    postMessage: async message => { if (!webviews.has(handle)) return false; tell('webview/message', { handle, message: encode(message) }); return true }
  }
  return view
}
handlers['webview/message'] = ({ handle, message }) => { webviews.get(handle)?.received.fire(decode(message)) }
handlers['webview/state'] = ({ handle, state }) => {
  const view = webviews.get(handle)
  if (!view) return
  view.state = state
  if (view.id) { saved.views ??= {}; saved.views[view.id] = state; void saveJson(file('state.json'), saved) }
}
handlers['webview/link'] = ({ url }) => {
  if (url.startsWith('command:')) { const [name, args] = url.slice(8).split('?'); return commands.executeCommand(name, ...(args ? [JSON.parse(decodeURIComponent(args))].flat() : [])) }
  return env.openExternal(Uri.parse(url))
}

const viewProviders = new Map(), viewWaiters = new Map(), views = new Map()
/** The app shows a view of the extension for the first time. */
handlers['view/open'] = async ({ id, title }) => {
  if (views.has(id)) return { handle: views.get(id).handle }
  const { provider, options } = viewProviders.get(id) ?? await new Promise(resolve => viewWaiters.set(id, resolve))
  const view = createWebview(options?.webviewOptions, saved.views?.[id])
  view.id = id
  const visibility = new EventEmitter(), disposed = new EventEmitter()
  let badge, description
  const api = {
    viewType: id, webview: view.api, title, visible: true, onDidChangeVisibility: visibility.event, onDidDispose: disposed.event,
    get badge() { return badge }, set badge(v) { badge = v; tell('view/badge', { id, badge: v?.value ? v : null }) },
    get description() { return description }, set description(v) { description = v; tell('view/description', { id, description: v ?? '' }) },
    show: preserveFocus => tell('view/show', { id, focus: !preserveFocus })
  }
  views.set(id, { handle: view.handle, api, visibility })
  setImmediate(async () => { try { await provider.resolveWebviewView(api, { state: view.state ? decode(view.state) : undefined }, noToken()) } catch (err) { log(err?.stack ?? err) } })
  return { handle: view.handle }
}
handlers['view/visible'] = ({ id, visible }) => { const v = views.get(id); if (v && v.api.visible !== visible) { v.api.visible = visible; v.visibility.fire() } }

const panels = new Map()
function createWebviewPanel(viewType, title, showOptions, options = {}) {
  const view = createWebview(options), changedState = new EventEmitter(), disposed = new EventEmitter()
  const panel = {
    viewType, webview: view.api, options, active: true, visible: true, viewColumn: 1, iconPath: undefined,
    get title() { return title }, set title(v) { title = v; tell('panel/title', { handle: view.handle, title: v }) },
    onDidChangeViewState: changedState.event, onDidDispose: disposed.event,
    reveal: () => tell('panel/show', { handle: view.handle }),
    dispose: () => { if (panels.has(view.handle)) { closed(); tell('panel/close', { handle: view.handle }) } }
  }
  const closed = () => { panels.delete(view.handle); webviews.delete(view.handle); disposed.fire() }
  panels.set(view.handle, { panel, changedState, closed })
  const column = typeof showOptions === 'object' ? showOptions?.viewColumn : showOptions
  tell('panel/create', { handle: view.handle, viewType, title, beside: column === -2 })
  return panel
}
handlers['panel/state'] = ({ handle, active, visible }) => { const p = panels.get(handle); if (p && (p.panel.active !== active || p.panel.visible !== visible)) { p.panel.active = active; p.panel.visible = visible; p.changedState.fire({ webviewPanel: p.panel }) } }
handlers['panel/closed'] = ({ handle }) => panels.get(handle)?.closed()
handlers['theme'] = next => { theme = next; ev.theme.fire(window.activeColorTheme) }

// ───────────────────────────── Commands ─────────────────────────────

const registered = new Map(), diffs = new Map()
/** Commands of the editor itself. The ones that need the window are the app's. */
const builtIn = {
  setContext: (key, value) => tell('context', { key, value: value ?? null }),
  noop: () => {},
  'vscode.open': async (uri, options) => { uri = Uri.isUri(uri) ? uri : Uri.parse(uri); if (/^https?$/.test(uri.scheme)) return env.openExternal(uri); if (uri.scheme === 'file') await call('editor/open', { path: realPath(uri), selection: options?.selection }); else await window.showTextDocument(uri) },
  'vscode.openWith': uri => builtIn['vscode.open'](uri),
  'vscode.diff': async (left, right, title) => {
    const read = async uri => { try { return (await openDocument(uri)).getText() } catch { return '' } }
    const key = `extension-diff:${right.scheme}:${extension.id}:${docKey(left)}:${docKey(right)}`
    diffs.set(key, { left, right })
    await call('editor/diff', { key, original: await read(left), content: await read(right), name: title ?? path.basename(right.path), file: path.basename(right.path) })
  },
  'vscode.openFolder': uri => call('folder/open', { path: uri ? realPath(uri) : null }),
  'workbench.action.openSettings': () => call('editor/open', { path: settingsFile }),
  'workbench.action.openSettingsJson': () => call('editor/open', { path: settingsFile }),
  revealFileInOS: uri => { const p = (uri ?? editor?.document.uri)?.fsPath; if (p) start(process.platform === 'win32' ? ['explorer.exe', `/select,${p}`] : process.platform === 'darwin' ? ['open', '-R', p] : ['xdg-open', path.dirname(p)]) },
  runCommands: async ({ commands: names }) => { let result; for (const c of names) result = await (typeof c === 'string' ? commands.executeCommand(c) : commands.executeCommand(c.command, ...(c.args === undefined ? [] : [c.args]))); return result },
  'vscode.getEditorLayout': () => ({ orientation: 0, groups: [{}] })
}
builtIn['_workbench.open'] = builtIn['vscode.open']; builtIn['_workbench.diff'] = builtIn['vscode.diff']
const start = ([program, ...args]) => { if (!process.env.CODEGRAVITY_NO_BROWSER) spawn(program, args, { detached: true, stdio: 'ignore' }).on('error', err => log(err.message)).unref() }

const commands = {
  registerCommand: (id, run, thisArg) => { registered.set(id, args => run.apply(thisArg, args)); return new Disposable(() => registered.delete(id)) },
  registerTextEditorCommand: (id, run, thisArg) => commands.registerCommand(id, (...args) => editor && editor.edit(b => run.call(thisArg, editor, b, ...args))),
  executeCommand: async (id, ...args) => {
    const own = registered.get(id)
    if (own) return own(args)
    if (builtIn[id]) return builtIn[id](...args)
    const { found } = await call('command', { id }) ?? {}
    if (!found) throw new Error(`command '${id}' not found`)
  },
  getCommands: async () => [...registered.keys(), ...Object.keys(builtIn)]
}
handlers['command'] = ({ id, args = [] }) => { if (!registered.has(id)) throw new Error(`command '${id}' not found`); return void registered.get(id)(args)?.catch?.(err => log(err?.stack ?? err)) }

// ───────────────────────────── Window ─────────────────────────────

const terminals = []
function createTerminal(options = {}, shellPath, shellArgs) {
  if (typeof options === 'string') options = { name: options, shellPath, shellArgs }
  let opened, id = null, cols
  const ready = new Promise(resolve => { opened = resolve })
  const terminal = {
    name: options.name ?? options.shellPath ?? 'Terminal', creationOptions: options, exitStatus: undefined, state: { isInteractedWith: false, shell: undefined }, shellIntegration: undefined, processId: ready.then(r => r?.pid),
    sendText: (text, newLine = true) => void ready.then(r => r && tell('terminal/write', { id: r.id, data: text + (newLine ? '\r' : '') })),
    show: preserveFocus => void ready.then(r => r && tell('terminal/show', { id: r.id, focus: !preserveFocus })),
    hide() {}, dispose: () => void ready.then(r => r && tell('terminal/close', { id: r.id }))
  }
  terminals.push(terminal)
  const cwd = options.cwd ? typeof options.cwd === 'string' ? options.cwd : options.cwd.fsPath : root()
  call('terminal/create', { name: terminal.name, cwd, program: options.shellPath, args: [options.shellArgs ?? []].flat(), env: Object.fromEntries(Object.entries(options.env ?? {}).filter(([, v]) => typeof v === 'string')) }).then(r => {
    terminal.id = r.id
    opened(r)
    ev.openTerminal.fire(terminal)
  }, err => { terminals.splice(terminals.indexOf(terminal), 1); opened(null); void window.showErrorMessage(err.message) })
  return terminal
}
handlers['terminal/closed'] = ({ id, exitCode }) => { const t = terminals.find(x => x.id === id); if (!t) return; terminals.splice(terminals.indexOf(t), 1); t.exitStatus = { code: exitCode, reason: 2 }; if (activeTerminal === t) handlers['terminal/active']({ id: null }); ev.closeTerminal.fire(t) }
let activeTerminal
handlers['terminal/active'] = ({ id }) => { const t = terminals.find(x => x.id === id); if (t !== activeTerminal) { activeTerminal = t; ev.activeTerminal.fire(t) } }

/** Variables that every new terminal gets: how a program running there finds the extension. */
function terminalVariables() {
  const values = new Map(), changes = {}
  const change = (type, make) => (name, value) => { values.set(name, { type, value }); changes[name] = make(value, process.env[name] ?? ''); tell('terminal/env', { env: changes }) }
  return {
    persistent: true, description: undefined, getScoped() { return this }, get: name => values.get(name), forEach: f => values.forEach((v, k) => f(k, v)), [Symbol.iterator]: () => values.entries(),
    replace: change(1, value => value), append: change(2, (value, old) => old + value), prepend: change(3, (value, old) => value + old),
    delete: name => { values.delete(name); delete changes[name]; tell('terminal/env', { env: changes }) }, clear: () => { values.clear(); for (const k of Object.keys(changes)) delete changes[k]; tell('terminal/env', { env: changes }) }
  }
}

function createOutputChannel(name, options) {
  const target = file(`${name.replace(/[^\w .-]/g, '_')}.log`)
  let buffer = '', timer, text = ''
  const flush = () => { timer = undefined; const now = buffer; buffer = ''; try { fs.mkdirSync(dataDir, { recursive: true }); fs.appendFileSync(target, now) } catch { /* only a log */ } }
  try { fs.rmSync(target, { force: true }) } catch { /* in use */ }
  const append = value => { buffer += value; text = (text + value).slice(-100000); timer ??= setTimeout(flush, 300) }
  const channel = { name, append, appendLine: v => append(v + '\n'), replace: v => { channel.clear(); append(v) }, clear: () => { buffer = ''; text = ''; fs.rmSync(target, { force: true }) }, show: () => { if (buffer) flush(); if (fs.existsSync(target)) void call('editor/open', { path: target }) }, hide() {}, dispose() {}, logLevel: 3, onDidChangeLogLevel: never }
  for (const level of ['trace', 'debug', 'info', 'warn', 'error']) channel[level] = (...args) => { if ((level === 'trace' || level === 'debug') && options?.log) return; append(`${new Date().toISOString()} [${level}] ${args.map(a => a instanceof Error ? a.stack : typeof a === 'string' ? a : safeJson(a)).join(' ')}\n`) }
  return channel
}

let nextItem = 0
function createStatusBarItem(a, b, c) {
  const [id, alignment = 1, priority] = typeof a === 'string' ? [a, b, c] : [undefined, a, b]
  const key = `s${++nextItem}`, fields = { id: id ?? key, alignment, priority, text: '', tooltip: undefined, command: undefined, color: undefined, backgroundColor: undefined, name: undefined }
  let shown = false
  const update = () => { if (shown) tell('status', { key, text: fields.text, tooltip: fields.tooltip?.value ?? fields.tooltip, command: fields.command, alignment, warning: /warning|error/.test(fields.backgroundColor?.id ?? '') }) }
  const item = { show: () => { shown = true; update() }, hide: () => { shown = false; tell('status', { key }) }, dispose: () => item.hide() }
  return new Proxy(item, { get: (t, k) => k in t ? t[k] : fields[k], set: (_t, k, v) => { fields[k] = v; update(); return true } })
}

const showMessage = level => async (message, ...rest) => {
  const options = rest[0] && typeof rest[0] === 'object' && !('title' in rest[0]) ? rest.shift() : {}
  const items = rest.filter(i => i !== undefined)
  const index = await call('message', { level, message: String(message), detail: options.detail, modal: !!options.modal, buttons: items.map(i => i.title ?? i) })
  return items[index]
}
const labelOf = i => typeof i === 'string' ? { label: i } : { label: i.label, description: i.description, detail: i.detail, picked: i.picked, separator: i.kind === -1 }
async function showQuickPick(items, options = {}) {
  const all = await items
  const chosen = await call('pick', { items: all.map(labelOf), title: options.title, placeholder: options.placeHolder, many: !!options.canPickMany })
  return chosen == null ? undefined : options.canPickMany ? chosen.map(i => all[i]) : all[chosen[0]]
}
function createQuickPick() {
  const accept = new EventEmitter(), hide = new EventEmitter(), select = new EventEmitter(), active = new EventEmitter()
  const pick = {
    items: [], selectedItems: [], activeItems: [], value: '', placeholder: '', title: undefined, buttons: [], canSelectMany: false, busy: false, enabled: true,
    onDidAccept: accept.event, onDidHide: hide.event, onDidChangeSelection: select.event, onDidChangeActive: active.event, onDidChangeValue: never, onDidTriggerButton: never, onDidTriggerItemButton: never,
    show: () => setTimeout(async () => { const r = await showQuickPick(pick.items, { title: pick.title, placeHolder: pick.placeholder, canPickMany: pick.canSelectMany }); if (r) { pick.selectedItems = pick.activeItems = [r].flat(); active.fire(pick.activeItems); select.fire(pick.selectedItems); accept.fire({}) } hide.fire({}) }, 0),
    hide() {}, dispose() {}
  }
  return pick
}
async function showInputBox(options = {}) {
  let { value } = options, problem
  for (;;) {
    value = await call('input', { title: options.title, prompt: problem ?? options.prompt, placeholder: options.placeHolder, value, password: !!options.password }) ?? undefined
    if (value === undefined) return undefined
    const answer = await options.validateInput?.(value)
    problem = answer?.message ?? answer
    if (!problem || answer?.severity < 3) return value
  }
}
function createInputBox() {
  const accept = new EventEmitter(), hide = new EventEmitter(), change = new EventEmitter()
  const box = { value: '', placeholder: '', prompt: undefined, title: undefined, password: false, buttons: [], enabled: true, busy: false, onDidAccept: accept.event, onDidHide: hide.event, onDidChangeValue: change.event, onDidTriggerButton: never, show: () => setTimeout(async () => { const v = await showInputBox({ title: box.title, prompt: box.prompt, placeHolder: box.placeholder, value: box.value, password: box.password }); if (v !== undefined) { box.value = v; change.fire(v); accept.fire() } hide.fire() }, 0), hide() {}, dispose() {} }
  return box
}
let nextProgress = 0
async function withProgress(options, task) {
  const key = `p${++nextProgress}`, source = new CancellationTokenSource()
  const show = message => tell('progress', { key, text: [options.title, message].filter(Boolean).join(': ') })
  show()
  try { return await task({ report: ({ message } = {}) => message && show(message) }, source.token) } finally { tell('progress', { key }) }
}
const nothing = new Proxy(function () {}, { get: (_t, k) => k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : nothing, apply: () => nothing })

const window = {
  get activeTextEditor() { return editor }, get visibleTextEditors() { return editors() }, get activeTerminal() { return activeTerminal }, get terminals() { return [...terminals] },
  activeNotebookEditor: undefined, visibleNotebookEditors: [], state: { focused: true, active: true }, tabGroups,
  get activeColorTheme() { return { kind: theme.kind === 'dark' ? 2 : 1 } },
  onDidChangeActiveTextEditor: ev.activeEditor.event, onDidChangeVisibleTextEditors: ev.visibleEditors.event, onDidChangeTextEditorSelection: ev.selection.event, onDidChangeWindowState: ev.windowState.event, onDidChangeActiveColorTheme: ev.theme.event,
  onDidOpenTerminal: ev.openTerminal.event, onDidCloseTerminal: ev.closeTerminal.event, onDidChangeActiveTerminal: ev.activeTerminal.event,
  createTerminal, createOutputChannel, createStatusBarItem, createWebviewPanel, createQuickPick, createInputBox, showQuickPick, showInputBox, withProgress,
  showInformationMessage: showMessage('info'), showWarningMessage: showMessage('warning'), showErrorMessage: showMessage('error'),
  showWorkspaceFolderPick: async () => workspace.workspaceFolders?.[0],
  showOpenDialog: async (o = {}) => (await call('dialog/open', { title: o.title ?? o.openLabel, folders: !!o.canSelectFolders && !o.canSelectFiles, many: !!o.canSelectMany, filters: o.filters, folder: o.defaultUri?.fsPath }))?.map(p => Uri.file(p)),
  showSaveDialog: async (o = {}) => { const p = await call('dialog/save', { title: o.title ?? o.saveLabel, filters: o.filters, path: o.defaultUri?.fsPath }); return p ? Uri.file(p) : undefined },
  showTextDocument: async (target, options) => {
    const doc = target instanceof TextDocument ? target : await openDocument(target.uri ?? target)
    const selection = (typeof options === 'object' ? options : undefined)?.selection
    if (doc.uri.scheme !== 'file') { await call('editor/text', { key: `extension-text:${doc.uri}`, name: path.basename(doc.uri.path) || 'Untitled', text: doc.getText() }); return new TextEditor(doc) }
    await call('editor/open', { path: realPath(doc.uri), selection })
    if (editor?.document !== doc) { const e = new TextEditor(doc); if (selection) e._selections = [new Selection(selection.start, selection.end)]; return e }
    return editor
  },
  setStatusBarMessage: (text, until) => { const key = `m${++nextItem}`; const gone = () => tell('status', { key }); tell('status', { key, text, alignment: 1 }); if (typeof until === 'number') setTimeout(gone, until); else until?.then?.(gone, gone); return new Disposable(gone) },
  createTextEditorDecorationType: () => ({ key: `d${++nextItem}`, dispose() {} }),
  registerWebviewViewProvider: (id, provider, options) => { const entry = { provider, options }; viewProviders.set(id, entry); viewWaiters.get(id)?.(entry); viewWaiters.delete(id); return new Disposable(() => viewProviders.delete(id)) },
  registerUriHandler: handler => { uriHandler = handler; return new Disposable(() => { uriHandler = undefined }) },
  createTreeView: (id, options) => { const view = treeView(id, options.treeDataProvider); return view },
  registerTreeDataProvider: (id, provider) => treeView(id, provider)
}
let uriHandler
handlers['window'] = ({ focused }) => { if (window.state.focused !== focused) { window.state = { focused, active: focused }; ev.windowState.fire(window.state) } }

// Lists: the app asks for the children of a node when it opens.
const trees = new Map()
function treeView(id, provider) {
  const tree = { provider, nodes: new Map(), next: 0 }, visibility = new EventEmitter(), select = new EventEmitter()
  trees.set(id, tree)
  const off = provider.onDidChangeTreeData?.(() => tell('tree/changed', { id }))
  tell('tree/changed', { id })
  let message, title
  return { visible: true, selection: [], onDidChangeVisibility: visibility.event, onDidChangeSelection: select.event, onDidExpandElement: never, onDidCollapseElement: never, onDidChangeCheckboxState: never, get message() { return message }, set message(v) { message = v; tell('tree/message', { id, message: v ?? '' }) }, get title() { return title }, set title(v) { title = v }, badge: undefined, reveal: async () => {}, dispose: () => { off?.dispose?.(); trees.delete(id) } }
}
handlers['tree/children'] = async ({ id, node }) => {
  const tree = trees.get(id)
  if (!tree) return []
  if (node == null) tree.nodes.clear()
  const children = await tree.provider.getChildren(node == null ? undefined : tree.nodes.get(node)) ?? []
  return Promise.all(children.map(async element => {
    const item = await tree.provider.getTreeItem(element), key = String(++tree.next)
    tree.nodes.set(key, element)
    const label = typeof item.label === 'object' ? item.label?.label : item.label
    return { key, label: label ?? (item.resourceUri ? path.basename(item.resourceUri.path) : ''), description: item.description === true ? '' : item.description, tooltip: item.tooltip?.value ?? item.tooltip, state: item.collapsibleState ?? 0, command: !!item.command, icon: item.iconPath?.id }
  }))
}
handlers['tree/run'] = async ({ id, node }) => { const tree = trees.get(id), element = tree?.nodes.get(node); const item = element !== undefined && await tree.provider.getTreeItem(element); if (item?.command) return void commands.executeCommand(item.command.command, ...(item.command.arguments ?? [])).catch(err => log(err?.stack ?? err)) }

const workspace = {
  fs: vscodeFs, workspaceFolders: undefined, workspaceFile: undefined, isTrusted: true, notebookDocuments: [], trustedDomains: [],
  get name() { return workspace.workspaceFolders?.[0]?.name }, get rootPath() { return root() }, get textDocuments() { return [...docs.values()].filter(d => !d.isClosed) },
  getConfiguration, findFiles, createFileSystemWatcher,
  getWorkspaceFolder: uri => workspace.workspaceFolders?.find(f => uri.scheme === 'file' && within(samePath(uri.fsPath), samePath(f.uri.fsPath))),
  asRelativePath: target => { const p = typeof target === 'string' ? target : target.fsPath, r = root(); return r && path.isAbsolute(p) && within(samePath(p), samePath(r)) && samePath(p) !== samePath(r) ? path.relative(r, p).replace(/\\/g, '/') : p },
  openTextDocument: async target => {
    if (Uri.isUri(target)) return openDocument(target)
    if (typeof target === 'string') return openDocument(Uri.file(target))
    const doc = new TextDocument(new Uri('untitled', '', `Untitled-${++nextItem}`), target?.content ?? '', target?.language)
    docs.set(docKey(doc.uri), doc)
    ev.openDoc.fire(doc)
    return doc
  },
  applyEdit: async edit => {
    try {
      for (const step of edit._steps) {
        if (step.create) { if (step.options?.overwrite || !await vscodeFs.stat(step.create).catch(() => null)) await vscodeFs.writeFile(step.create, step.options?.contents ?? new Uint8Array()); else if (!step.options?.ignoreIfExists) return false }
        else if (step.remove) await vscodeFs.delete(step.remove, { recursive: step.options?.recursive }).catch(err => { if (!step.options?.ignoreIfNotExists) throw err })
        else if (step.from) await vscodeFs.rename(step.from, step.to, step.options)
        else { const doc = await openDocument(step.uri); await setText(doc, applyEdits(doc, step.edits)) }
      }
      return true
    } catch (err) { log(err?.stack ?? err); return false }
  },
  saveAll: async () => { for (const d of docs.values()) if (d.isDirty && !d.isUntitled) await d.save(); return true },
  save: async uri => (await docs.get(docKey(uri))?.save()) ? uri : undefined,
  registerTextDocumentContentProvider: (scheme, provider) => { contentProviders.set(scheme, provider); return new Disposable(() => contentProviders.delete(scheme)) },
  registerFileSystemProvider: (scheme, provider) => { fileProviders.set(scheme, provider); return new Disposable(() => fileProviders.delete(scheme)) },
  updateWorkspaceFolders: () => false,
  onDidOpenTextDocument: ev.openDoc.event, onDidCloseTextDocument: ev.closeDoc.event, onDidChangeTextDocument: ev.changeDoc.event, onDidSaveTextDocument: ev.saveDoc.event, onWillSaveTextDocument: never,
  onDidChangeConfiguration: ev.configuration.event, onDidChangeWorkspaceFolders: ev.folders.event, onDidCreateFiles: ev.createFiles.event, onDidDeleteFiles: ev.deleteFiles.event, onDidRenameFiles: ev.renameFiles.event
}

const env = {
  appName: 'CodeGravity', appHost: 'desktop', get appRoot() { return path.dirname(process.execPath) }, uriScheme: 'codegravity', uiKind: 1, remoteName: undefined, isNewAppInstall: false, isTelemetryEnabled: false, logLevel: 3,
  language: 'en', machineId: '', sessionId: crypto.randomUUID(), shell: process.env.COMSPEC ?? process.env.SHELL ?? '/bin/sh',
  onDidChangeTelemetryEnabled: never, onDidChangeShell: never, onDidChangeLogLevel: never,
  createTelemetryLogger: () => ({ logUsage() {}, logError() {}, dispose() {}, onDidChangeEnableStates: never, isUsageEnabled: false, isErrorsEnabled: false }),
  clipboard: { readText: async () => await call('clipboard/read') ?? '', writeText: text => call('clipboard/write', { text }) },
  asExternalUri: async uri => uri,
  openExternal: async uri => {
    const url = uri.toString()
    // Only what a browser or a mail program opens: a "file:" could be a program.
    if (!/^(https?|mailto):/i.test(url)) return false
    start(process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url])
    return true
  }
}

let problems = []
handlers['diagnostics'] = ({ items }) => {
  const uris = new Map([...problems, ...items].map(i => [i.path, Uri.file(i.path)]))
  problems = items
  ev.diagnostics.fire({ uris: [...uris.values()] })
}
const own = new Map()
const languages = {
  getLanguages: async () => [...new Set(Object.values(LANGUAGES))],
  setTextDocumentLanguage: async (doc, id) => { doc.languageId = id; return doc },
  match: (selector, doc) => [selector].flat().some(s => typeof s === 'string' ? s === '*' || s === doc.languageId : (!s.language || s.language === doc.languageId || s.language === '*') && (!s.scheme || s.scheme === doc.uri.scheme) && (!s.pattern || patternOf(s.pattern).test.test(workspace.asRelativePath(doc.uri)))) ? 10 : 0,
  getDiagnostics: uri => {
    const all = new Map()
    for (const i of problems) { const u = Uri.file(i.path), key = docKey(u); if (!all.has(key)) all.set(key, [u, []]); all.get(key)[1].push(Object.assign(new plainClasses.Diagnostic(toRange(i.range), i.message, i.severity), { source: i.source, code: i.code })) }
    return uri ? all.get(docKey(uri))?.[1] ?? [] : [...all.values()]
  },
  onDidChangeDiagnostics: ev.diagnostics.event,
  createDiagnosticCollection: name => {
    const items = new Map(), id = `${++nextItem}`
    const update = uri => { own.set(id, items); if (uri.scheme === 'file') tell('diagnostics', { owner: `${name ?? id}`, path: uri.fsPath, items: (items.get(docKey(uri))?.[1] ?? []).map(d => ({ range: d.range, message: d.message, severity: d.severity, source: d.source })) }) }
    const collection = { name, set: (uri, list) => { if (!Uri.isUri(uri)) { for (const [u, l] of uri) collection.set(u, l); return } items.set(docKey(uri), [uri, list ?? []]); update(uri) }, delete: uri => { items.delete(docKey(uri)); update(uri) }, clear: () => { const all = [...items.values()]; items.clear(); all.forEach(([u]) => update(u)) }, get: uri => items.get(docKey(uri))?.[1], has: uri => items.has(docKey(uri)), forEach: f => items.forEach(([u, l]) => f(u, l, collection)), dispose: () => collection.clear(), get size() { return items.size }, [Symbol.iterator]: () => items.values() }
    return collection
  },
  createLanguageStatusItem: id => ({ id, dispose() {} })
}

/** What isn't here: events that never happen and registrations that do nothing are harmless, and the rest doesn't exist. */
const missing = new Set()
const complete = (name, target) => new Proxy(target, {
  get(t, key) {
    if (key in t || typeof key !== 'string' || key === '__esModule' || key === 'then') return t[key]
    if (!missing.has(name + key)) { missing.add(name + key); log(`not available: ${name}.${key}`) }
    if (/^on(Did|Will)[A-Z]/.test(key)) return never
    if (/^(register|create|set)[A-Z]/.test(key)) return () => nothing
    return undefined
  }
})

const vscode = complete('vscode', {
  version: '1.120.0', Disposable, EventEmitter, CancellationTokenSource, Uri, Position, Range, Selection, FileSystemError, TextEdit, WorkspaceEdit, MarkdownString, SnippetString, ThemeIcon, RelativePattern, ...plainClasses, ...enums,
  commands, env: complete('env', env), window: complete('window', window), workspace: complete('workspace', workspace), languages: complete('languages', languages),
  extensions: { get all() { return [extension] }, getExtension: id => id.toLowerCase() === extension.id.toLowerCase() ? extension : undefined, onDidChange: never },
  l10n: { t: (message, ...args) => { const [text, values] = typeof message === 'object' ? [message.message, message.args ?? []] : [message, args]; const from = values.length === 1 && typeof values[0] === 'object' ? values[0] : values; return text.replace(/\{(\w+)\}/g, (all, k) => from[k] ?? all) }, bundle: undefined, uri: undefined },
  comments: { createCommentController: (id, label) => ({ id, label, createCommentThread: (uri, range, comments) => ({ uri, range, comments, dispose() {} }), dispose() {} }) },
  authentication: { getSession: async () => undefined, getAccounts: async () => [], onDidChangeSessions: never, registerAuthenticationProvider: () => new Disposable() },
  lm: complete('lm', { selectChatModels: async () => [], tools: [] }), chat: complete('chat', {}), scm: complete('scm', {}), debug: complete('debug', { activeDebugSession: undefined, breakpoints: [] }), tasks: complete('tasks', { taskExecutions: [], fetchTasks: async () => [] }), tests: complete('tests', {}), notebooks: complete('notebooks', {})
})

// ───────────────────────────── Start ─────────────────────────────

const load = Module._load
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest) }

handlers['start'] = async params => {
  init = params
  dataDir = params.dataDir
  await fsp.mkdir(dataDir, { recursive: true })
  logFile = file('extension.log')
  fs.rmSync(logFile, { force: true })
  manifest = JSON.parse(await fsp.readFile(path.join(params.extensionPath, 'package.json'), 'utf8'))
  settingsFile = file('settings.json')
  for (const part of [manifest.contributes?.configuration ?? []].flat()) for (const [key, value] of Object.entries(part.properties ?? {})) defaults[key] = value.default ?? { boolean: false, string: '', number: 0, integer: 0, array: [], object: {} }[value.type]
  userSettings = await readJson(settingsFile, null) ?? {}
  if (!fs.existsSync(settingsFile)) await saveJson(settingsFile, userSettings)
  saved = { global: {}, workspace: {}, ...await readJson(file('state.json'), {}) }
  if (params.workspace) workspace.workspaceFolders = [{ uri: Uri.file(params.workspace), name: path.basename(params.workspace) || params.workspace, index: 0 }]
  env.language = params.language
  env.machineId = saved.machine ??= crypto.randomBytes(32).toString('hex')
  theme = params.theme
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  port = server.address().port
  handlers.documents(params)

  const save = () => saveJson(file('state.json'), saved), extensionUri = Uri.file(params.extensionPath)
  const workspaceKey = params.workspace ? crypto.createHash('sha1').update(samePath(params.workspace)).digest('hex') : 'none'
  const workspaceDir = file(`workspace-${workspaceKey.slice(0, 12)}`), globalDir = file('global'), logDir = file('logs')
  for (const dir of [workspaceDir, globalDir, logDir]) await fsp.mkdir(dir, { recursive: true })
  const secretsChanged = new EventEmitter()
  const context = {
    subscriptions: [], extensionPath: params.extensionPath, extensionUri, extensionMode: 1, asAbsolutePath: p => path.join(params.extensionPath, p),
    globalState: memento(saved.global, save), workspaceState: memento(saved.workspace[workspaceKey] ??= {}, save),
    globalStorageUri: Uri.file(globalDir), globalStoragePath: globalDir, storageUri: Uri.file(workspaceDir), storagePath: workspaceDir, logUri: Uri.file(logDir), logPath: logDir,
    // Encrypted by the app the same way as its own API keys.
    secrets: {
      keys: async () => Object.keys(saved.secrets ?? {}),
      get: async key => saved.secrets?.[key] === undefined ? undefined : await call('secret/open', { value: saved.secrets[key] }) ?? undefined,
      store: async (key, value) => { const closed = await call('secret/close', { value }); (saved.secrets ??= {})[key] = closed; await save(); secretsChanged.fire({ key }) },
      delete: async key => { delete saved.secrets?.[key]; await save(); secretsChanged.fire({ key }) },
      onDidChange: secretsChanged.event
    },
    environmentVariableCollection: terminalVariables(),
    languageModelAccessInformation: { onDidChange: never, canSendRequest: () => undefined }
  }
  extension = { id: params.id, extensionUri, extensionPath: params.extensionPath, isActive: false, packageJSON: manifest, extensionKind: 1, exports: undefined, activate: async () => extension.exports }
  context.extension = extension
  configurationChanged([])
  watchSettings()

  let main = path.resolve(params.extensionPath, manifest.main)
  if (!fs.existsSync(main) && fs.existsSync(main + '.js')) main += '.js'
  const loaded = /\.mjs$/.test(main) || (manifest.type === 'module' && !/\.cjs$/.test(main)) ? await import(pathToFileURL(main)) : require(main)
  extension.exports = await (loaded.activate ?? loaded.default?.activate)?.(context)
  extension.isActive = true
  const stop = async () => { try { await (loaded.deactivate ?? loaded.default?.deactivate)?.() } catch (err) { log(err?.stack ?? err) } context.subscriptions.forEach(s => { try { s?.dispose?.() } catch { /* leaving anyway */ } }) }
  handlers['stop'] = async () => { await Promise.race([stop(), new Promise(r => setTimeout(r, 1500))]) }
  log(`active on Node ${process.version}, ${os.platform()}`)
  return { commands: [...registered.keys()] }
}
