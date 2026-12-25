import * as monaco from 'monaco-editor'
import { useEditorStore } from '@/stores/editorStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useLspStore } from '@/stores/lspStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { basename } from '@/utils/path'
import { LspConnection } from './connection'
import { LANGUAGE_SERVERS, protocolLanguage, type LanguageServer } from './servers'
import { registerProviders } from './providers'

/** How long a server stays without files of its languages open: some use a lot of memory. */
const IDLE_MS = 60_000

/** Compares files however each side spells them: "file:///J%3A/x" and "file:///j:/x" are the same. */
export function pathKey(uri: string | monaco.Uri): string {
  const path = (typeof uri === 'string' ? monaco.Uri.parse(uri) : uri).fsPath
  return path.replace(/\\/g, '/').toLowerCase()
}

/** A path from a server, spelled like the rest of the app's (tabs are matched by exact path). */
export function appPath(uri: string | monaco.Uri): string {
  const path = (typeof uri === 'string' ? monaco.Uri.parse(uri) : uri).fsPath
  const open = useEditorStore.getState().openFiles.find(f => f.path.toLowerCase() === path.toLowerCase())
  if (open) return open.path
  const root = useSettingsStore.getState().workspacePath
  if (path.toLowerCase().startsWith(root.toLowerCase())) return root + path.slice(root.length)
  return path.replace(/^[a-z]:/, drive => drive.toUpperCase())
}

const isOpen = (model: monaco.editor.ITextModel) => {
  const key = pathKey(model.uri)
  return model.uri.scheme === 'file' && useEditorStore.getState().openFiles.some(f => f.kind === 'text' && pathKey(monaco.Uri.file(f.path)) === key)
}

export class LspClient {
  private connection: LspConnection | null = null
  private ready = false
  private documents = new Map<monaco.editor.ITextModel, { version: number; sent: number; listener: monaco.IDisposable }>()
  private disposables: monaco.IDisposable[] = []
  private readonly owner: string
  capabilities: any = {}

  constructor(readonly server: LanguageServer, readonly root: string, private readonly onStop: () => void) {
    this.owner = `lsp:${server.name}`
  }

  async start() {
    useLspStore.getState().setStatus(this.server.name, 'starting')
    try {
      const { connection, processId } = await LspConnection.start(this.server.command, this.root, (method, params) => this.notified(method, params), () => this.stop('failed'))
      this.connection = connection
      const rootUri = monaco.Uri.file(this.root).toString()
      const res = await connection.request<{ capabilities: unknown }>('initialize', {
        processId,
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: basename(this.root) }],
        capabilities: {
          general: { positionEncodings: ['utf-16'] },
          window: { workDoneProgress: true },
          workspace: { workspaceFolders: true, configuration: true, workspaceEdit: { documentChanges: true } },
          textDocument: {
            synchronization: { didSave: true },
            publishDiagnostics: { relatedInformation: false, tagSupport: { valueSet: [1, 2] } },
            completion: {
              contextSupport: true,
              completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], deprecatedSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } }
            },
            hover: { contentFormat: ['markdown', 'plaintext'] },
            signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true } },
            definition: { linkSupport: true },
            references: {}, formatting: {}, rename: {},
            documentSymbol: { hierarchicalDocumentSymbolSupport: true }
          }
        }
      })
      this.capabilities = res.capabilities
      connection.notify('initialized', {})
      this.ready = true
      this.disposables.push(...registerProviders(this))
      this.syncOpenFiles()
      useLspStore.getState().setStatus(this.server.name, 'running')
    } catch (err) {
      console.debug(`${this.server.name}:`, err)
      this.stop('failed')
    }
  }

  stop(status: 'stopped' | 'failed' = 'stopped') {
    if (!this.connection && !this.ready && status === 'stopped') return
    this.connection?.stop()
    this.connection = null
    this.ready = false
    for (const [model, doc] of this.documents) {
      doc.listener.dispose()
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, this.owner, [])
    }
    this.documents.clear()
    this.disposables.forEach(d => d.dispose())
    this.disposables = []
    useLspStore.getState().setStatus(this.server.name, status)
    this.onStop()
  }

  /** Tells the server which of its files are open and which aren't any more. */
  syncOpenFiles() {
    if (!this.ready) return
    for (const model of monaco.editor.getModels()) {
      if (this.documents.has(model) || !this.server.languages.includes(model.getLanguageId()) || !isOpen(model)) continue
      const doc = { version: 1, sent: 1, listener: model.onDidChangeContent(() => this.changed(model)) }
      this.documents.set(model, doc)
      this.connection!.notify('textDocument/didOpen', {
        textDocument: { uri: model.uri.toString(), languageId: protocolLanguage(model.getLanguageId()), version: 1, text: model.getValue() }
      })
    }
    for (const [model, doc] of this.documents) {
      if (!model.isDisposed() && isOpen(model)) continue
      doc.listener.dispose()
      this.documents.delete(model)
      this.connection!.notify('textDocument/didClose', { textDocument: { uri: model.uri.toString() } })
    }
  }

  /** Servers that check the project's files on disk (Rust) wait for this. */
  saved(path: string) {
    const key = pathKey(monaco.Uri.file(path))
    for (const model of this.documents.keys()) {
      if (pathKey(model.uri) !== key) continue
      this.flush(model)
      this.connection?.notify('textDocument/didSave', { textDocument: { uri: model.uri.toString() }, text: model.getValue() })
    }
  }

  private changed(model: monaco.editor.ITextModel) {
    const doc = this.documents.get(model)
    if (!doc) return
    const version = ++doc.version
    // While typing, only the last state matters.
    setTimeout(() => { if (doc.version === version) this.flush(model) }, 150)
  }

  private flush(model: monaco.editor.ITextModel) {
    const doc = this.documents.get(model)
    if (!doc || doc.sent === doc.version || model.isDisposed()) return
    doc.sent = doc.version
    this.connection?.notify('textDocument/didChange', {
      textDocument: { uri: model.uri.toString(), version: doc.version },
      contentChanges: [{ text: model.getValue() }]
    })
  }

  /** Asks about a document, once the server has its latest text. Null if it can't answer. */
  async ask<T>(model: monaco.editor.ITextModel, method: string, params: object = {}, token?: monaco.CancellationToken): Promise<T | null> {
    if (!this.documents.has(model) || !this.connection) return null
    this.flush(model)
    try {
      const result = await this.connection.request<T>(method, { textDocument: { uri: model.uri.toString() }, ...params })
      return token?.isCancellationRequested ? null : result
    } catch { return null }
  }

  /** A request that isn't about one document. */
  async resolve<T>(method: string, params: unknown): Promise<T | null> {
    return this.connection ? this.connection.request<T>(method, params).catch(() => null) : null
  }

  private notified(method: string, params: any) {
    if (method !== 'textDocument/publishDiagnostics') return
    const key = pathKey(params.uri)
    const model = [...this.documents.keys()].find(m => pathKey(m.uri) === key)
    if (!model || model.isDisposed()) return
    const { MarkerSeverity } = monaco
    monaco.editor.setModelMarkers(model, this.owner, params.diagnostics.map((d: any) => ({
      startLineNumber: d.range.start.line + 1, startColumn: d.range.start.character + 1,
      endLineNumber: d.range.end.line + 1, endColumn: d.range.end.character + 1,
      message: typeof d.message === 'string' ? d.message : d.message.value,
      source: d.source,
      severity: [MarkerSeverity.Error, MarkerSeverity.Error, MarkerSeverity.Warning, MarkerSeverity.Info, MarkerSeverity.Hint][d.severity ?? 1],
      tags: d.tags
    })))
  }
}

const clients = new Map<string, LspClient>()
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** Languages that an extension takes care of. */
let covered = new Set<string>()
export function setCovered(languages: Set<string>) {
  if ([...languages].join() === [...covered].join()) return
  covered = languages
  for (const client of [...clients.values()]) if (client.server.languages.every(l => covered.has(l))) client.stop()
  updateServers()
}

/** Starts and stops servers as files open and close. */
export function updateServers() {
  const { workspacePath } = useSettingsStore.getState()
  const models = monaco.editor.getModels().filter(isOpen)
  const { activePane, activeFilePath, splitActiveFilePath } = useEditorStore.getState()
  const front = activePane === 'split' ? splitActiveFilePath : activeFilePath
  useLspStore.setState({ language: front ? models.find(m => pathKey(m.uri) === pathKey(monaco.Uri.file(front)))?.getLanguageId() ?? '' : '' })

  for (const client of [...clients.values()]) {
    if (client.root !== workspacePath) client.stop()
    else client.syncOpenFiles()
  }
  const { status } = useLspStore.getState()
  for (const server of LANGUAGE_SERVERS) {
    const needed = models.some(m => server.languages.includes(m.getLanguageId()) && !covered.has(m.getLanguageId()))
    const running = clients.get(server.name)
    if (running && !needed && !idleTimers.has(server.name)) {
      idleTimers.set(server.name, setTimeout(() => { idleTimers.delete(server.name); running.stop() }, IDLE_MS))
    }
    if (!needed) continue
    clearTimeout(idleTimers.get(server.name))
    idleTimers.delete(server.name)
    // One that failed isn't started again by itself: it would fail forever.
    if (running || !workspacePath || (status[server.name] ?? 'stopped') !== 'stopped') continue
    void startServer(server, workspacePath)
  }
}

async function startServer(server: LanguageServer, root: string) {
  const { setStatus } = useLspStore.getState()
  setStatus(server.name, 'starting')
  if (!await window.codegravity.lspInstalled(server.command[0])) { setStatus(server.name, 'missing'); return }
  const client = new LspClient(server, root, () => { if (clients.get(server.name) === client) clients.delete(server.name) })
  clients.set(server.name, client)
  await client.start()
  // Files, or the whole folder, may have changed meanwhile.
  updateServers()
}

/** For after installing a server, or when it failed. */
export function retryServer(name: string) {
  useLspStore.getState().setStatus(name, 'stopped')
  updateServers()
}

let started = false
/** Called once, when the code editor loads. */
export function startLanguageServers() {
  if (started) return
  started = true
  let timer: ReturnType<typeof setTimeout>
  const soon = () => { clearTimeout(timer); timer = setTimeout(updateServers, 50) }
  monaco.editor.onDidCreateModel(soon)
  monaco.editor.onDidChangeModelLanguage(soon)
  let paths = ''
  useEditorStore.subscribe((state, before) => {
    if (state.activeFilePath !== before.activeFilePath || state.splitActiveFilePath !== before.splitActiveFilePath || state.activePane !== before.activePane) soon()
    if (state.openFiles === before.openFiles) return
    for (const file of state.openFiles) {
      if (file.kind === 'text' && !file.isDirty && before.openFiles.some(f => f.path === file.path && f.isDirty)) clients.forEach(c => c.saved(file.path))
    }
    const now = state.openFiles.map(f => f.path).join('\n')
    if (now !== paths) { paths = now; soon() }
  })
  useSettingsStore.subscribe((state, before) => { if (state.workspacePath !== before.workspacePath) soon() })

  // Going to a definition in a file that isn't open: Monaco only knows about the ones that are.
  monaco.editor.registerEditorOpener({
    openCodeEditor: async (_source, resource, where) => {
      if (resource.scheme !== 'file') return false
      const path = appPath(resource)
      await openFileInEditor(path, basename(path))
      if (where) {
        const range = 'startLineNumber' in where ? where : { startLineNumber: where.lineNumber, startColumn: where.column, endLineNumber: where.lineNumber, endColumn: where.column }
        const length = range.endLineNumber === range.startLineNumber ? range.endColumn - range.startColumn : 0
        useEditorStore.getState().setPendingReveal({ path, line: range.startLineNumber, column: range.startColumn - 1, length })
      }
      return true
    }
  })
  updateServers()
}
