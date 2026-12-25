import { create } from 'zustand'
import { Terminal as XTerm } from '@xterm/xterm'
import { useEditorStore, type OpenFile } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { InstalledExtension } from '@/stores/extensionsStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { basename } from '@/utils/path'
import { commandsOf, containersOf } from './contributions'
import { hostTheme, type HostTheme } from './hostTheme'
import { matches, setContext } from './when'

/**
 * The other side of src-tauri/host/host.cjs: one of these for each extension that runs code. It
 * tells the extension what happens in the editor and does what the extension asks of it.
 */

export type HostStatus = 'starting' | 'running' | 'needsNode' | 'failed'
export interface StatusItem { key: string; host: ExtensionHost; text: string; tooltip?: string; command?: unknown; alignment: number; warning?: boolean }
export interface Notice { key: string; extension: string; level: string; message: string; detail?: string; modal: boolean; buttons: string[]; answer: (index: number | null) => void }
export interface Prompt { key: string; kind: 'pick' | 'input'; title?: string; prompt?: string; placeholder?: string; value?: string; password?: boolean; many?: boolean; items?: PickItem[]; answer: (value: any) => void }
export interface PickItem { label: string; description?: string; detail?: string; picked?: boolean; separator?: boolean }
export interface ExtensionTerminal { id: string; name: string; term: XTerm; host: ExtensionHost }

interface HostsState {
  status: Record<string, HostStatus>
  errors: Record<string, string>
  statusItems: StatusItem[]
  notices: Notice[]
  prompts: Prompt[]
  progress: { key: string; text: string }[]
  terminals: ExtensionTerminal[]
  badges: Record<string, { value: number; tooltip?: string } | null>
  /** The address each web page is at, by extension and handle. */
  pages: Record<string, string>
  /** Changes when a list has something new to show. */
  trees: Record<string, number>
  treeMessages: Record<string, string>
}
export const useHostsStore = create<HostsState>(() => ({
  status: {}, errors: {}, statusItems: [], notices: [], prompts: [], progress: [], terminals: [], badges: {}, pages: {}, trees: {}, treeMessages: {}
}))
const update = (change: (s: HostsState) => Partial<HostsState>) => useHostsStore.setState(change)

const hosts = new Map<string, ExtensionHost>()
export const hostOf = (id: string) => hosts.get(id)
let round = 0

const isDocument = (f: OpenFile) => f.kind === 'text' && !f.readOnly
const sameFile = (a: string, b: string) => a === b || (a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase() && navigator.userAgent.includes('Windows'))
const openPath = (path: string) => useEditorStore.getState().openFiles.find(f => sameFile(f.path, path))?.path
const activePath = () => { const s = useEditorStore.getState(); return s.activePane === 'split' ? s.splitActiveFilePath : s.activeFilePath }

export class ExtensionHost {
  private key: string
  private seq = 0
  private waiting = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>()
  private starting?: Promise<boolean>
  private sent = new Map<string, OpenFile>()
  private sentActive: string | null | undefined
  private sentTabs = ''
  private frames = new Map<string, { frame: HTMLIFrameElement; ready: boolean; queue: unknown[] }>()
  private closed = false
  running = false
  terminalEnv: Record<string, string> = {}
  /** Where it keeps its settings and its log. */
  dataDir = ''

  constructor(readonly extension: InstalledExtension) { this.key = `ext-${extension.id}-${++round}` }

  /** Starts the extension if it isn't running yet. Resolves to whether it is. */
  start(): Promise<boolean> {
    return this.starting ??= this.launch().catch(err => { this.fail(String(err?.message ?? err)); return false })
  }

  private setStatus(status: HostStatus) { update(s => ({ status: { ...s.status, [this.extension.id]: status } })) }
  private fail(error: string) {
    if (this.closed) return
    this.running = false
    update(s => ({ errors: { ...s.errors, [this.extension.id]: error } }))
    this.setStatus('failed')
  }

  private async launch() {
    this.setStatus('starting')
    const { workspacePath, language } = useSettingsStore.getState()
    const res = await window.codegravity.hostStart(this.key, this.extension.id, workspacePath, message => {
      if (message) void this.receive(JSON.parse(message))
      else { this.waiting.forEach(w => w.reject(new Error('ended'))); this.fail('t:extensions.stopped') }
    })
    if (!res.success) {
      if (res.needsNode) this.setStatus('needsNode')
      else this.fail(res.error ?? '')
      return false
    }
    this.dataDir = res.dataDir
    if (this.closed) { window.codegravity.lspStop(this.key); return false }
    await this.call('start', {
      id: this.extension.id, extensionPath: res.extensionPath, dataDir: res.dataDir, workspace: workspacePath || null, language,
      theme: await hostTheme(), ...this.documents()
    })
    this.running = true
    this.setStatus('running')
    this.syncTabs()
    this.tell('window', { focused: document.hasFocus() })
    return true
  }

  async stop() {
    if (this.closed) return
    this.closed = true
    if (this.running) await Promise.race([this.call('stop').catch(() => {}), new Promise(r => setTimeout(r, 2000))])
    this.running = false
    window.codegravity.lspStop(this.key)
    const id = this.extension.id
    const mine = (path: string) => path.startsWith(`webview:${id}:`)
    useEditorStore.getState().openFiles.filter(f => mine(f.path)).forEach(f => useEditorStore.getState().closeFileEverywhere(f.path))
    useHostsStore.getState().terminals.filter(t => t.host === this).forEach(t => window.codegravity.terminalDispose(t.id))
    useHostsStore.getState().notices.filter(n => n.extension === this.extension.name).forEach(n => n.answer(null))
    update(s => ({
      statusItems: s.statusItems.filter(i => i.host !== this),
      progress: s.progress.filter(p => !p.key.startsWith(this.key)),
      prompts: s.prompts.filter(p => !p.key.startsWith(this.key)),
      status: without(s.status, id), errors: without(s.errors, id),
      pages: Object.fromEntries(Object.entries(s.pages).filter(([key]) => !key.startsWith(`${id}:`)))
    }))
  }

  // ───── Messages ─────

  private write(message: object) { window.codegravity.lspSend(this.key, JSON.stringify({ jsonrpc: '2.0', ...message })) }
  tell(method: string, params: object = {}) { if (this.running) this.write({ method, params }) }
  call<T = any>(method: string, params: object = {}): Promise<T> {
    return new Promise((resolve, reject) => { const id = ++this.seq; this.waiting.set(id, { resolve, reject }); this.write({ id, method, params }) })
  }
  private async receive(message: any) {
    if (!message.method) {
      const w = this.waiting.get(message.id)
      this.waiting.delete(message.id)
      if (message.error) w?.reject(new Error(message.error.message))
      else w?.resolve(message.result)
      return
    }
    if (this.closed && message.id === undefined) return
    try {
      const result = await this.requests[message.method]?.(message.params)
      if (message.id !== undefined) this.write({ id: message.id, result: result ?? null })
    } catch (err: any) {
      if (message.id !== undefined) this.write({ id: message.id, error: { code: -32000, message: String(err?.message ?? err) } })
    }
  }

  async run(command: string, args: unknown[] = []) {
    if (!await this.start()) return
    this.sync()
    this.tell('command', { id: command, args })
  }

  // ───── What the editor tells ─────

  private documents() {
    const open = useEditorStore.getState().openFiles.filter(isDocument)
    const documents = open.map(f => ({ path: f.path, dirty: f.isDirty, text: this.sent.get(f.path)?.content === f.content ? undefined : f.content }))
    this.sent = new Map(open.map(f => [f.path, f]))
    const active = activePath()
    this.sentActive = active && this.sent.has(active) ? active : null
    return { documents, active: this.sentActive }
  }
  /** Sends what changed in the open files since the last time. */
  sync() {
    if (!this.running) return
    const open = useEditorStore.getState().openFiles.filter(isDocument)
    const active = activePath(), current = active && open.some(f => f.path === active) ? active : null
    if (current !== this.sentActive || open.length !== this.sent.size || open.some(f => this.sent.get(f.path) !== f)) this.tell('documents', this.documents())
    this.syncTabs()
  }
  private syncTabs() {
    const { openFiles, primaryTabs, splitTabs } = useEditorStore.getState(), active = activePath()
    const tabs = [...new Set([...primaryTabs, ...splitTabs])].flatMap(path => {
      const f = openFiles.find(o => o.path === path)
      return f ? [{ key: f.path, path: f.path, label: f.name, kind: f.kind, dirty: f.isDirty, active: path === active, viewType: f.kind === 'webview' ? f.diffOf : undefined }] : []
    })
    const text = JSON.stringify(tabs)
    if (text !== this.sentTabs) { this.sentTabs = text; this.tell('tabs', { tabs }) }
  }
  theme(theme: HostTheme) {
    this.tell('theme', theme)
    this.frames.forEach(f => f.frame.contentWindow?.postMessage({ codegravity: 'theme', value: theme }, '*'))
  }

  // ───── Web pages ─────

  attach(handle: string, frame: HTMLIFrameElement) {
    const entry = { frame, ready: false, queue: this.frames.get(handle)?.queue ?? [] }
    this.frames.set(handle, entry)
    return () => { if (this.frames.get(handle) === entry) this.frames.delete(handle) }
  }
  private post(handle: string, message: unknown) {
    const entry = this.frames.get(handle)
    if (entry?.ready) entry.frame.contentWindow?.postMessage({ codegravity: 'message', value: message }, '*')
    else if (entry) entry.queue.push(message)
    else this.frames.set(handle, { frame: document.createElement('iframe'), ready: false, queue: [message] })
  }
  /** A page sent something. Returns whether it was one of this extension's. */
  fromPage(event: MessageEvent): boolean {
    const found = [...this.frames].find(([, f]) => f.frame.contentWindow && f.frame.contentWindow === event.source)
    if (!found) return false
    const [handle, entry] = found
    if (new URL(entry.frame.src).origin !== event.origin) return true
    const { codegravity: type, value } = event.data
    if (type === 'ready') { entry.ready = true; entry.queue.splice(0).forEach(m => this.post(handle, m)) }
    if (type === 'message') this.tell('webview/message', { handle, message: value })
    if (type === 'state') this.tell('webview/state', { handle, state: value })
    if (type === 'link') this.tell('webview/link', { url: value })
    if (type === 'key') window.dispatchEvent(new KeyboardEvent('keydown', { ...value, bubbles: true, cancelable: true }))
    if (type === 'focus' && value) document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) // Closes open menus, as a click anywhere does.
    return true
  }
  reloaded(handle: string) { const f = this.frames.get(handle); if (f) f.ready = false }

  // ───── What the extension asks ─────

  private requests: Record<string, (p: any) => unknown> = {
    context: ({ key, value }) => setContext({ [key]: value }),
    configuration: ({ values }) => setContext(Object.fromEntries(Object.entries(values).map(([k, v]) => [`config.${k}`, v]))),
    command: async ({ id }) => ({ found: await runForeign(id) }),

    'webview/page': ({ handle, url }) => { this.reloaded(handle); update(s => ({ pages: { ...s.pages, [`${this.extension.id}:${handle}`]: url } })) },
    'webview/message': ({ handle, message }) => this.post(handle, message),
    'view/show': ({ id, focus }) => showView(id, focus),
    'view/badge': ({ id, badge }) => update(s => ({ badges: { ...s.badges, [id]: badge } })),
    'panel/create': ({ handle, viewType, title, beside }) => {
      const store = useEditorStore.getState()
      if (beside && store.splitDirection === 'none') store.splitEditorRight()
      else if (beside) store.setActivePane(store.activePane === 'split' ? 'primary' : 'split')
      store.openFile({ path: `webview:${this.extension.id}:${handle}`, name: title, content: '', kind: 'webview', diffOf: viewType, isDirty: false })
    },
    'panel/title': ({ handle, title }) => { const path = `webview:${this.extension.id}:${handle}`; useEditorStore.setState(s => ({ openFiles: s.openFiles.map(f => f.path === path ? { ...f, name: title } : f) })) },
    'panel/show': ({ handle }) => showTab(`webview:${this.extension.id}:${handle}`),
    'panel/close': ({ handle }) => useEditorStore.getState().closeFileEverywhere(`webview:${this.extension.id}:${handle}`),

    'editor/open': async ({ path, selection }) => {
      const open = openPath(path)
      if (open) showTab(open)
      else await openFileInEditor(path, basename(path))
      if (selection) reveal(open ?? path, selection)
      this.sync()
    },
    'editor/text': ({ key, name, text }) => useEditorStore.getState().openFile({ path: key, name, content: text, kind: 'text', readOnly: true, isDirty: false }),
    'editor/diff': ({ key, name, original, content, file }) => { useEditorStore.getState().openFile({ path: key, name, original, content, diffOf: file, kind: 'diff', isDirty: false }); this.sync() },
    'editor/reveal': ({ path, range }) => { const open = openPath(path); if (open) reveal(open, range) },
    'document/set': ({ path, text }) => { const open = openPath(path); if (open) useEditorStore.getState().setFileContent(open, text) },
    'document/save': ({ path }) => { const open = openPath(path); return open ? useEditorStore.getState().saveFile(open) : false },
    'tabs/close': ({ keys }) => keys.forEach((key: string) => {
      const s = useEditorStore.getState()
      if (s.openFiles.find(f => f.path === key)?.isDirty) s.requestClose([key], s.splitTabs.includes(key) ? 'split' : 'primary')
      else s.closeFileEverywhere(key)
    }),
    'files/changed': () => { void useExplorerStore.getState().refresh(); void useEditorStore.getState().reloadCleanFiles() },
    'files/trash': async ({ path }) => { const res = await window.codegravity.fsDelete(path); if (!res.success) throw new Error(res.error) },
    'folder/open': async ({ path }) => { const chosen = path ?? await window.codegravity.selectFolder(); if (chosen) useSettingsStore.getState().setWorkspacePath(chosen) },
    diagnostics: async ({ owner, path, items }) => (await import('./editorBridge')).setProblems(`${this.extension.id}/${owner}`, openPath(path) ?? path, items),

    message: ({ level, message, detail, modal, buttons }) => new Promise(resolve => {
      const key = `${this.key}:${++this.seq}`
      const answer = (index: number | null) => { update(s => ({ notices: s.notices.filter(n => n.key !== key) })); resolve(index) }
      update(s => ({ notices: [...s.notices, { key, extension: this.extension.name, level, message, detail, modal, buttons, answer }] }))
    }),
    pick: p => this.ask('pick', p),
    input: p => this.ask('input', p),
    progress: ({ key, text }) => { const id = `${this.key}:${key}`; update(s => ({ progress: [...s.progress.filter(p => p.key !== id), ...(text ? [{ key: id, text }] : [])] })) },
    status: ({ key, text, ...rest }) => {
      const id = `${this.key}:${key}`
      update(s => {
        const item = { key: id, host: this, text, ...rest }
        if (!text) return { statusItems: s.statusItems.filter(i => i.key !== id) }
        return { statusItems: s.statusItems.some(i => i.key === id) ? s.statusItems.map(i => i.key === id ? item : i) : [...s.statusItems, item] }
      })
    },
    'dialog/open': async ({ title, folders, many, filters, folder }) => {
      const paths = await window.codegravity.hostDialog({ kind: folders ? many ? 'folders' : 'folder' : many ? 'files' : 'file', title, path: folder, filters: plainFilters(filters) })
      return paths.length ? paths : null
    },
    'dialog/save': async ({ title, filters, path }) => (await window.codegravity.hostDialog({ kind: 'save', title, path, filters: plainFilters(filters) }))[0] ?? null,
    'clipboard/read': () => navigator.clipboard.readText().catch(() => ''),
    'clipboard/write': ({ text }) => navigator.clipboard.writeText(text),
    'secret/open': ({ value }) => window.codegravity.hostSecret(value, true),
    'secret/close': async ({ value }) => { const closed = await window.codegravity.hostSecret(value, false); if (closed === null) throw new Error('No encryption available'); return closed },

    'terminal/env': ({ env }) => { this.terminalEnv = env },
    'terminal/create': async ({ name, cwd, program, args, env }) => {
      const term = new XTerm({ cursorBlink: true, fontSize: 13, fontFamily: 'Consolas, "Courier New", monospace', scrollback: 5000 })
      const { id, pid } = await window.codegravity.terminalCreate({ cwd, program: program || undefined, args: program ? args : undefined, env: { ...extensionTerminalEnv(), ...env }, cols: 100, rows: 24 })
      term.onData(data => window.codegravity.terminalWrite(id, data))
      term.onResize(({ cols, rows }) => window.codegravity.terminalResize(id, cols, rows))
      const offData = window.codegravity.onTerminalData(e => { if (e.id === id) term.write(e.data) })
      const offExit = window.codegravity.onTerminalExit(e => {
        if (e.id !== id) return
        offData(); offExit()
        term.dispose()
        update(s => ({ terminals: s.terminals.filter(t => t.id !== id) }))
        if (useEditorStore.getState().bottomView === `terminal:${id}`) useEditorStore.setState({ bottomView: '' })
        this.tell('terminal/closed', { id, exitCode: e.exitCode })
      })
      update(s => ({ terminals: [...s.terminals, { id, name, term, host: this }] }))
      return { id, pid }
    },
    'terminal/write': ({ id, data }) => window.codegravity.terminalWrite(id, data),
    'terminal/show': ({ id, focus }) => {
      useEditorStore.setState({ terminalVisible: true, bottomView: `terminal:${id}` })
      if (focus) setTimeout(() => useHostsStore.getState().terminals.find(t => t.id === id)?.term.focus(), 100)
    },
    'terminal/close': ({ id }) => window.codegravity.terminalDispose(id),

    'tree/changed': ({ id }) => update(s => ({ trees: { ...s.trees, [id]: (s.trees[id] ?? 0) + 1 } })),
    'tree/message': ({ id, message }) => update(s => ({ treeMessages: { ...s.treeMessages, [id]: message } }))
  }

  private ask(kind: 'pick' | 'input', options: object) {
    return new Promise(resolve => {
      const key = `${this.key}:${++this.seq}`
      const answer = (value: any) => { update(s => ({ prompts: s.prompts.filter(p => p.key !== key) })); resolve(value) }
      update(s => ({ prompts: [...s.prompts, { key, kind, ...options, answer }] }))
    })
  }
}

function without<T>(from: Record<string, T>, key: string) { const { [key]: _, ...rest } = from; return rest }

/** An empty list of endings, or "*", means any file. */
function plainFilters(filters?: Record<string, string[]>) {
  const some = Object.entries(filters ?? {}).filter(([, endings]) => Array.isArray(endings) && endings.length && !endings.includes('*'))
  return some.length ? Object.fromEntries(some) : undefined
}

function showTab(path: string) {
  const s = useEditorStore.getState(), pane = s.primaryTabs.includes(path) ? 'primary' : 'split'
  if (!s.openFiles.some(f => f.path === path)) return
  s.setActiveFile(path, pane)
  s.setActivePane(pane)
}

function reveal(path: string, { start, end }: { start: { line: number; character: number }; end: { line: number; character: number } }) {
  useEditorStore.getState().setPendingReveal({ path, line: start.line + 1, column: start.character, length: start.line === end.line ? end.character - start.character : 0 })
}

/** Brings the panel with this view to the front. */
export function showView(viewId: string, focus = true): boolean {
  for (const { extension } of hosts.values()) {
    const container = containersOf(extension).find(c => c.views.some(v => v.id === viewId) && matches(c.when))
    if (!container) continue
    if (container.place === 'left') useEditorStore.setState({ leftPanel: `view:${container.key}` })
    if (container.place === 'right') useEditorStore.setState({ rightView: container.key, agentPanelOpen: true })
    if (container.place === 'bottom') useEditorStore.setState({ bottomView: container.key, terminalVisible: true })
    if (focus) setTimeout(() => document.querySelector<HTMLElement>(`[data-view="${CSS.escape(viewId)}"] iframe`)?.focus(), 150)
    return true
  }
  return false
}

/** Commands an extension asks for that aren't its own. */
async function runForeign(id: string): Promise<boolean> {
  const s = useEditorStore.getState()
  const view = /^(.+)\.focus$/.exec(id)?.[1]
  if (view && showView(view)) return true
  const container = /^workbench\.view\.extension\.(.+)$/.exec(id)?.[1]
  if (container) {
    const first = [...hosts.values()].flatMap(h => containersOf(h.extension)).find(c => c.key.endsWith(`/${container}`) && matches(c.when))?.views[0]
    return !!first && showView(first.id)
  }
  const own: Record<string, () => unknown> = {
    'workbench.action.files.save': () => { const path = activePath(); return path && s.saveFile(path) },
    'workbench.action.files.saveAll': () => s.saveAll(),
    'workbench.action.closeActiveEditor': () => { const path = activePath(); if (path) s.requestClose([path], s.activePane) },
    'workbench.action.terminal.focus': () => s.setTerminalVisible(true),
    'workbench.action.terminal.toggleTerminal': () => s.toggleTerminal(),
    'workbench.action.toggleSidebarVisibility': () => s.setLeftPanel(s.leftPanel ? null : 'explorer'),
    'workbench.view.explorer': () => s.setLeftPanel('explorer'),
    'workbench.view.extensions': () => s.setLeftPanel('extensions'),
    'workbench.action.showCommands': () => useEditorStore.setState({ paletteOpen: true }),
    'workbench.action.reloadWindow': () => restartHosts(),
    'workbench.action.focusActiveEditorGroup': async () => (await import('@/lib/monacoRef')).editorAction('')
  }
  if (own[id]) { await own[id](); return true }
  for (const host of hosts.values()) if (commandsOf(host.extension).some(c => c.id === id)) { await host.run(id); return true }
  // Things of VS Code's window that have no equivalent here: nothing happens, as with an empty selection there.
  return /^(workbench|editor|notebook|vscode|list)\./.test(id)
}

/** A command with its arguments, as extensions attach them to buttons and status items. */
export function runCommand(host: ExtensionHost, command: unknown) {
  if (typeof command === 'string') void host.run(command)
  else if (command && typeof command === 'object') { const { command: id, arguments: args } = command as { command: string; arguments?: unknown[] }; void host.run(id, args) }
}

export const extensionTerminalEnv = () => Object.assign({}, ...[...hosts.values()].map(h => h.terminalEnv)) as Record<string, string>

/** Extensions that must start with the window; the others wait until something of theirs is used. */
function startsAtOnce(extension: InstalledExtension) {
  const events = extension.activationEvents
  return events.some(e => e === '*' || e === 'onStartupFinished' || e.startsWith('workspaceContains:') || e.startsWith('onWebviewPanel:'))
}
const languageEvents = (extension: InstalledExtension) => extension.activationEvents.flatMap(e => e.startsWith('onLanguage:') ? [e.slice(11)] : e === 'onLanguage' ? ['*'] : [])

/** Starts and stops what is needed for these to be the ones running. */
export async function setHosts(extensions: InstalledExtension[]) {
  const wanted = new Map(extensions.map(e => [e.id, e]))
  await Promise.all([...hosts].filter(([id, host]) => wanted.get(id)?.version !== host.extension.version).map(([id, host]) => { hosts.delete(id); return host.stop() }))
  for (const extension of extensions) {
    if (hosts.has(extension.id)) continue
    const host = new ExtensionHost(extension)
    hosts.set(extension.id, host)
    if (startsAtOnce(extension)) void host.start()
  }
  wakeByLanguage()
}
export async function stopHost(id: string) { const host = hosts.get(id); hosts.delete(id); await host?.stop() }
export async function restartHosts() {
  const extensions = [...hosts.values()].map(h => h.extension)
  await setHosts([])
  await setHosts(extensions)
}

function wakeByLanguage() {
  const path = activePath()
  if (!path) return
  const ending = path.split('.').pop()!.toLowerCase()
  for (const host of hosts.values()) {
    const wanted = languageEvents(host.extension)
    if (wanted.includes('*') || wanted.some(l => host.extension.languages[ending] === l || COMMON[ending] === l)) void host.start()
  }
}
const COMMON: Record<string, string> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', tsx: 'typescriptreact', py: 'python', rs: 'rust', go: 'go', md: 'markdown', json: 'json', html: 'html', css: 'css', java: 'java', c: 'c', cpp: 'cpp', cs: 'csharp', php: 'php', rb: 'ruby', yml: 'yaml', yaml: 'yaml', sh: 'shellscript' }

const each = (action: (host: ExtensionHost) => void) => hosts.forEach(action)

let timer: ReturnType<typeof setTimeout> | undefined
let panelTabs = new Set<string>()
useEditorStore.subscribe((state, before) => {
  if (!hosts.size) return
  if (state.openFiles !== before.openFiles || state.activeFilePath !== before.activeFilePath || state.splitActiveFilePath !== before.splitActiveFilePath || state.activePane !== before.activePane) {
    const active = activePath(), file = state.openFiles.find(f => f.path === active)
    setContext({
      activeWebviewPanelId: file?.kind === 'webview' ? file.diffOf : undefined, isInDiffEditor: file?.kind === 'diff', activeEditorGroupEmpty: !file, inWelcome: false,
      activeEditor: file?.kind, editorIsOpen: !!file, resourceFilename: file && isDocument(file) ? file.name : undefined, resourcePath: file && isDocument(file) ? file.path : undefined,
      resourceExtname: file && isDocument(file) ? /\.[^.]*$/.exec(file.name)?.[0] : undefined, resourceLangId: file && COMMON[file.name.split('.').pop()!.toLowerCase()], editorLangId: file && COMMON[file.name.split('.').pop()!.toLowerCase()],
      resourceScheme: file && (isDocument(file) ? 'file' : /^extension-diff:([\w-]+):/.exec(file.path)?.[1])
    })
    const now = new Set(state.openFiles.filter(f => f.kind === 'webview').map(f => f.path))
    for (const path of new Set([...now, ...panelTabs])) {
      const [, id, handle] = path.split(':')
      if (!now.has(path)) hostOf(id)?.tell('panel/closed', { handle })
      else hostOf(id)?.tell('panel/state', { handle, active: path === active, visible: path === state.activeFilePath || path === state.splitActiveFilePath })
    }
    panelTabs = now
    if (active !== (before.activePane === 'split' ? before.splitActiveFilePath : before.activeFilePath)) wakeByLanguage()
    // While typing, a moment later: the whole text goes each time.
    clearTimeout(timer)
    timer = setTimeout(() => each(h => h.sync()), 120)
  }
})
let folder = ''
useSettingsStore.subscribe(state => {
  setContext({ workspaceFolderCount: state.workspacePath ? 1 : 0, workbenchState: state.workspacePath ? 'folder' : 'empty' })
  if (state.workspacePath === folder) return
  folder = state.workspacePath
  void restartHosts()
})
export const sendTheme = async () => { if (hosts.size) { const theme = await hostTheme(); each(h => h.theme(theme)) } }
export const tellAll = (method: string, params: object) => each(h => h.tell(method, params))

window.addEventListener('message', event => { if (event.data?.codegravity && event.source !== window) for (const host of hosts.values()) if (host.fromPage(event)) return })
window.addEventListener('focus', () => tellAll('window', { focused: true }))
window.addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus()) tellAll('window', { focused: false }) }))
document.addEventListener('focusin', event => {
  const target = event.target as HTMLElement
  const code = !!target.closest('.monaco-editor'), terminal = !!target.closest('.xterm'), input = /^(INPUT|TEXTAREA)$/.test(target.tagName)
  setContext({ editorFocus: code, editorTextFocus: code, textInputFocus: code || input, inputBoxFocus: !code && !terminal && input, terminalFocus: terminal, listFocus: false })
})
