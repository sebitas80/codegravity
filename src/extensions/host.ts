import { create } from 'zustand'
import { Terminal as XTerm } from '@xterm/xterm'
import { saving, useEditorStore, type OpenFile } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { InstalledExtension } from '@/stores/extensionsStore'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { basename, joinPath } from '@/utils/path'
import { commandsOf, containersOf } from './contributions'
import { hostTheme, type HostTheme } from './hostTheme'
import { languageIdOf, languageMaps, useLanguageStore } from './languageIds'
import { globMatches } from './glob'
import { matches, setContext } from './when'

/**
 * The other side of src-tauri/host/host.cjs: one of these for each extension that runs code,
 * together with the ones it needs. It tells the extension what happens in the editor and does what the extension asks of it.
 */

export type HostStatus = 'starting' | 'running' | 'needsNode' | 'failed'
export interface StatusItem { key: string; host: ExtensionHost; text: string; tooltip?: string; command?: unknown; alignment: number; warning?: boolean }
export interface Notice { key: string; extension: string; level: string; message: string; detail?: string; modal: boolean; buttons: string[]; answer: (index: number | null) => void }
export interface Prompt { key: string; kind: 'pick' | 'input'; title?: string; prompt?: string; placeholder?: string; value?: string; password?: boolean; many?: boolean; items?: PickItem[]; answer: (value: any) => void }
export interface PickItem { label: string; description?: string; detail?: string; picked?: boolean; separator?: boolean }
export interface ExtensionTerminal { id: string; name: string; term: XTerm; host: ExtensionHost; close: () => void; end: (exitCode: number) => void }

export interface Button { icon: string; tooltip?: string }
export interface LiveInput { key: string; kind: 'pick' | 'input'; title?: string; placeholder?: string; value: string; password?: boolean; prompt?: string; busy?: boolean; many?: boolean; buttons: Button[]; items?: (PickItem & { always?: boolean; buttons: Button[] })[]; chosen?: number[] }
export interface SourceControl { key: string; id: string; label: string; count: number; accept: boolean; input: { value: string; placeholder: string } | null; groups: { id: string; label: string; context?: string; resources: { name: string; folder: string; context?: string; faded?: boolean; struck?: boolean; tooltip?: string }[] }[] }
export interface TestItem { key: string; id: string; label: string; description?: string; busy: boolean; state?: 'queued' | 'running' | 'passed' | 'failed' | 'skipped'; message?: string; duration?: number; path?: string; line?: number; more: boolean; children: TestItem[] }
export interface TestController { key: string; label: string; refresh: boolean; profiles: { key: string; label: string; kind: number; isDefault: boolean }[]; items: TestItem[] }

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
  /** What the extensions that asked to show it print. */
  outputs: { key: string; host: ExtensionHost; name: string; text: string }[]
  treeTexts: Record<string, { message?: string; title?: string; description?: string }>
  reveals: Record<string, { keys: string[]; select: boolean; at: number }>
  /** Lists and boxes that the extension keeps changing while they are on screen. */
  live: (LiveInput & { host: ExtensionHost })[]
  scm: (SourceControl & { host: ExtensionHost })[]
  tests: (TestController & { host: ExtensionHost })[]
}
export const useHostsStore = create<HostsState>(() => ({
  status: {}, errors: {}, statusItems: [], notices: [], prompts: [], progress: [], terminals: [], badges: {}, pages: {}, trees: {}, treeTexts: {}, reveals: {}, live: [], scm: [], tests: [], outputs: []
}))
const update = (change: (s: HostsState) => Partial<HostsState>) => useHostsStore.setState(change)

const hosts = new Map<string, ExtensionHost>()
export const hostOf = (id: string) => hosts.get(id)
export const allHosts = () => [...new Set(hosts.values())]
let round = 0
/** What needs the code editor, loaded with it. */
const bridge = () => import('./editorBridge')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const isDocument = (f: OpenFile) => f.kind === 'text' && !f.readOnly
const sameFile = (a: string, b: string) => a === b || (a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase() && navigator.userAgent.includes('Windows'))
export const openPath = (path: string) => useEditorStore.getState().openFiles.find(f => sameFile(f.path, path))?.path
const activePath = () => { const s = useEditorStore.getState(); return s.activePane === 'split' ? s.splitActiveFilePath : s.activeFilePath }

export class ExtensionHost {
  readonly key: string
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
  readonly id: string
  private data = ''
  private active = new Map<string, Promise<boolean>>()

  constructor(readonly extensions: InstalledExtension[]) { this.id = extensions[0].id; this.key = `ext-${this.id}-${++round}` }

  /** Where one of its extensions keeps its settings and its log; '' until it has started. */
  dataDirOf(id: string) { return this.data && joinPath(this.data, id) }
  has(command: string) { return this.extensions.find(e => commandsOf(e).some(c => c.id === command)) }

  /** Starts one of its extensions if it isn't running yet. Resolves to whether it is. */
  start(id: string): Promise<boolean> {
    const known = this.active.get(id)
    if (known) return known
    const starting = (async () => {
      this.setStatus(id, 'starting')
      if (!await (this.starting ??= this.launch().catch(err => { this.fail(String(err?.message ?? err)); return false }))) return false
      try { await this.call('activate', { id }) } catch (err: any) {
        if (!this.closed && this.running) { update(s => ({ errors: { ...s.errors, [id]: String(err?.message ?? err) } })); this.setStatus(id, 'failed') }
        return false
      }
      if (this.closed) return false
      this.setStatus(id, 'running')
      return true
    })()
    this.active.set(id, starting)
    return starting
  }

  private setStatus(id: string, status: HostStatus) { update(s => ({ status: { ...s.status, [id]: status } })) }
  private failAll(status: HostStatus, error?: string) {
    if (this.closed) return
    this.running = false
    for (const id of this.active.keys()) {
      if (error !== undefined) update(s => ({ errors: { ...s.errors, [id]: error } }))
      this.setStatus(id, status)
    }
  }
  private fail(error: string) { this.failAll('failed', error) }

  private async launch() {
    const { workspacePath, language } = useSettingsStore.getState()
    const res = await window.codegravity.hostStart(this.key, this.extensions.map(e => e.id), workspacePath, message => {
      if (message) void this.receive(JSON.parse(message))
      else { this.waiting.forEach(w => w.reject(new Error('ended'))); this.fail('t:extensions.stopped') }
    })
    if (!res.success) {
      if (res.needsNode) this.failAll('needsNode')
      else this.fail(res.error ?? '')
      return false
    }
    this.data = res.data
    if (this.closed) { window.codegravity.lspStop(this.key); return false }
    await this.call('start', {
      extensions: this.extensions.map(e => ({ id: e.id, name: e.name, path: joinPath(res.extensions, e.id), dir: joinPath(res.data, e.id) })),
      languages: languageMaps(), workspace: workspacePath || null, language, theme: await hostTheme(), ...this.documents()
    })
    this.running = true
    this.syncTabs()
    this.tell('window', { focused: document.hasFocus() })
    void bridge().then(b => b.sendAll(this))
    startListeners.forEach(f => f(this))
    return true
  }

  async stop() {
    if (this.closed) return
    this.closed = true
    if (this.running) await Promise.race([this.call('stop').catch(() => {}), new Promise(r => setTimeout(r, 2000))])
    this.running = false
    window.codegravity.lspStop(this.key)
    const ids = this.extensions.map(e => e.id), names = this.extensions.map(e => e.name)
    useEditorStore.getState().openFiles.filter(f => f.path.startsWith(`webview:${this.id}:`)).forEach(f => useEditorStore.getState().closeFileEverywhere(f.path))
    useHostsStore.getState().terminals.filter(t => t.host === this).forEach(t => t.close())
    useHostsStore.getState().notices.filter(n => names.includes(n.extension)).forEach(n => n.answer(null))
    if (this.active.size) void bridge().then(b => b.forget(this))
    if (this.active.size) void import('./providers').then(p => p.forget(this))
    stopListeners.forEach(f => f(this))
    const mine = (key: string) => key.startsWith(`${this.key}:`)
    update(s => ({
      statusItems: s.statusItems.filter(i => i.host !== this), progress: s.progress.filter(p => !mine(p.key)), prompts: s.prompts.filter(p => !mine(p.key)),
      live: s.live.filter(l => l.host !== this), outputs: s.outputs.filter(o => o.host !== this), scm: s.scm.filter(c => c.host !== this), tests: s.tests.filter(c => c.host !== this),
      status: without(s.status, ids), errors: without(s.errors, ids),
      pages: Object.fromEntries(Object.entries(s.pages).filter(([key]) => !key.startsWith(`${this.id}:`)))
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

  async run(command: string, args: unknown[] = [], wait = false) {
    const owner = this.has(command)
    // A command of one that isn't running is what starts it.
    if (!await this.start((owner ?? this.extensions[0]).id)) return
    await this.upToDate()
    if (wait) return this.call('command', { id: command, args, wait })
    this.tell('command', { id: command, args })
  }
  /** Sends at once what was waiting for a pause: a command counts on it. */
  async upToDate() { this.sync(); (await bridge()).sendSelection() }

  // ───── What the editor tells ─────

  private documents() {
    const open = useEditorStore.getState().openFiles.filter(isDocument)
    const documents = open.map(f => ({ path: f.path, dirty: f.isDirty, language: languageIdOf(f.path), text: this.sent.get(f.path)?.content === f.content ? undefined : f.content }))
    this.sent = new Map(open.map(f => [f.path, f]))
    const active = activePath()
    this.sentActive = active && this.sent.has(active) ? active : null
    const { activeFilePath, splitActiveFilePath } = useEditorStore.getState()
    return { documents, active: this.sentActive, visible: [activeFilePath, splitActiveFilePath].filter(p => p && this.sent.has(p)) }
  }
  /** One whose language has changed goes again. */
  resend(path: string) { this.sent.delete(path); this.sync() }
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
    command: async ({ id, args }) => {
      const done = await runForeign(id, args)
      // The extension must find the text and the cursor as the command has left them.
      await this.upToDate()
      return done
    },
    override: async ({ id, on }) => (await bridge()).override(this, id, on),

    'webview/page': ({ handle, url }) => { this.reloaded(handle); update(s => ({ pages: { ...s.pages, [`${this.id}:${handle}`]: url } })) },
    'webview/message': ({ handle, message }) => this.post(handle, message),
    'view/show': ({ id, focus }) => showView(id, focus),
    'view/badge': ({ id, badge }) => update(s => ({ badges: { ...s.badges, [id]: badge } })),
    'panel/create': ({ handle, viewType, title, beside }) => {
      const store = useEditorStore.getState()
      if (beside && store.splitDirection === 'none') store.splitEditorRight()
      else if (beside) store.setActivePane(store.activePane === 'split' ? 'primary' : 'split')
      store.openFile({ path: `webview:${this.id}:${handle}`, name: title, content: '', kind: 'webview', diffOf: viewType, isDirty: false })
    },
    'panel/title': ({ handle, title }) => { const path = `webview:${this.id}:${handle}`; useEditorStore.setState(s => ({ openFiles: s.openFiles.map(f => f.path === path ? { ...f, name: title } : f) })) },
    'panel/show': ({ handle }) => showTab(`webview:${this.id}:${handle}`),
    'panel/close': ({ handle }) => useEditorStore.getState().closeFileEverywhere(`webview:${this.id}:${handle}`),

    'editor/open': async ({ path, selection }) => {
      const open = openPath(path)
      if (open) showTab(open)
      else await openFileInEditor(path, basename(path))
      if (selection) reveal(open ?? path, selection)
      this.sync()
    },
    'editor/text': ({ key, name, text }) => useEditorStore.getState().openFile({ path: key, name, content: text, kind: 'text', readOnly: true, isDirty: false }),
    'editor/diff': ({ key, name, original, content, file }) => { useEditorStore.getState().openFile({ path: key, name, original, content, diffOf: file, kind: 'diff', isDirty: false }); this.sync() },
    'editor/select': async ({ path, selections }) => (await bridge()).select(path, selections),
    'editor/options': async ({ path, options }) => (await bridge()).setOptions(path, options),
    'editor/scroll': async ({ path, range, type }) => (await bridge()).scroll(path, range, type),
    'editor/snippet': async ({ path, text, selections }) => (await bridge()).insertSnippet(path, text, selections),
    'document/edit': async ({ path, edits, before, after }) => { const done = await (await bridge()).edit(path, edits, before, after); this.sync(); return done },
    'document/language': ({ path, language }) => { const open = openPath(path); if (open) useLanguageStore.getState().setLanguage(open, language) },
    'decoration/type': async ({ type, options }) => (await bridge()).decorationType(`${this.key}/${type}`, options),
    'decoration/set': async ({ path, type, items }) => (await bridge()).decorate(`${this.key}/${type}`, openPath(path) ?? path, items),
    'custom/show': ({ path, viewType }) => openCustomEditor(path, viewType),
    'custom/dirty': ({ handle, dirty }) => { const path = `webview:${this.id}:${handle}`; useEditorStore.setState(s => ({ openFiles: s.openFiles.map(f => f.path === path ? { ...f, isDirty: dirty } : f) })) },
    'editor/reveal': ({ path, range }) => { const open = openPath(path); if (open) reveal(open, range) },
    'document/set': async ({ path, text }) => (await bridge()).setText(path, text),
    'document/save': ({ path }) => { const open = openPath(path); return open ? useEditorStore.getState().saveFile(open) : false },
    'tabs/close': ({ keys }) => keys.forEach((key: string) => {
      const s = useEditorStore.getState()
      if (s.openFiles.find(f => f.path === key)?.isDirty) s.requestClose([key], s.splitTabs.includes(key) ? 'split' : 'primary')
      else s.closeFileEverywhere(key)
    }),
    'files/changed': () => { void useExplorerStore.getState().refresh(); void useEditorStore.getState().reloadCleanFiles() },
    'files/trash': async ({ path }) => { const res = await window.codegravity.fsDelete(path); if (!res.success) throw new Error(res.error) },
    'folder/open': async ({ path }) => { const chosen = path ?? await window.codegravity.selectFolder(); if (chosen) useSettingsStore.getState().setWorkspacePath(chosen) },
    'language/register': async p => (await import('./providers')).register(this, p),
    'language/unregister': async ({ id }) => (await import('./providers')).unregister(this, id),
    'language/changed': async ({ id }) => (await import('./providers')).changed(this, id),
    'language/configuration': async p => (await import('./providers')).configure(this, p),
    'pick/show': ({ key, ...rest }) => update(s => { const item = { key, host: this, ...rest }, mine = (l: { key: string; host: ExtensionHost }) => l.key === key && l.host === this; return { live: s.live.some(mine) ? s.live.map(l => mine(l) ? item : l) : [...s.live, item] } }),
    'pick/hide': ({ key }) => update(s => ({ live: s.live.filter(l => l.key !== key || l.host !== this) })),
    'scm/update': p => update(s => ({ scm: upsert(s.scm, { ...p, host: this }, !!p.groups) })),
    'tests/update': p => update(s => ({ tests: upsert(s.tests, { ...p, host: this }, !!p.items) })),
    ...Object.fromEntries(['session', 'event', 'verified', 'start', 'setBreakpoints'].map(name => [`debug/${name}`, async (p: any) => (await import('./debug')).fromHost(this, name, p)])),
    diagnostics: async ({ owner, path, items }) => (await import('./editorBridge')).setProblems(`${this.id}/${owner}`, openPath(path) ?? path, items),

    message: ({ from, level, message, detail, modal, buttons }) => new Promise(resolve => {
      const key = `${this.key}:${++this.seq}`
      const answer = (index: number | null) => { update(s => ({ notices: s.notices.filter(n => n.key !== key) })); resolve(index) }
      update(s => ({ notices: [...s.notices, { key, extension: from, level, message, detail, modal, buttons, answer }] }))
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
    'terminal/create': async ({ name, cwd, program, args, env, pty, keep }) => {
      const term = new XTerm({ cursorBlink: true, fontSize: 13, fontFamily: 'Consolas, "Courier New", monospace', scrollback: 5000 })
      const { id, pid } = pty ? { id: `pty-${++round}`, pid: null }
        : await window.codegravity.terminalCreate({ cwd, program: program || undefined, args: program ? args : undefined, env: { ...extensionTerminalEnv(), ...env }, cols: 100, rows: 24 })
      let ended: number | undefined
      const gone = (exitCode?: number) => {
        offData(); offExit()
        if (!useHostsStore.getState().terminals.some(t => t.id === id)) return
        term.dispose()
        update(s => ({ terminals: s.terminals.filter(t => t.id !== id) }))
        if (useEditorStore.getState().bottomView === `terminal:${id}`) useEditorStore.setState({ bottomView: '' })
        this.tell('terminal/closed', { id, exitCode })
      }
      const end = (exitCode: number) => {
        if (!keep) return gone(exitCode)
        // A task's stays to be read; the next key closes it.
        ended = exitCode
        term.write(`\r\n\x1b[2m[${exitCode}]\x1b[0m\r\n`)
        this.tell('terminal/exited', { id, exitCode })
      }
      const offData = pty ? () => {} : window.codegravity.onTerminalData(e => { if (e.id === id) term.write(e.data) })
      const offExit = pty ? () => {} : window.codegravity.onTerminalExit(e => { if (e.id === id) end(e.exitCode) })
      term.onData(data => ended !== undefined ? gone(ended) : pty ? this.tell('terminal/input', { id, data }) : window.codegravity.terminalWrite(id, data))
      term.onResize(({ cols, rows }) => pty ? this.tell('terminal/size', { id, cols, rows }) : window.codegravity.terminalResize(id, cols, rows))
      const close = () => { if (!pty && ended === undefined) window.codegravity.terminalDispose(id); else gone(ended) }
      update(s => ({ terminals: [...s.terminals, { id, name, term, host: this, close, end }] }))
      return { id, pid, cols: 100, rows: 24 }
    },
    'terminal/output': ({ id, data }) => useHostsStore.getState().terminals.find(t => t.id === id)?.term.write(data),
    'terminal/name': ({ id, name }) => update(s => ({ terminals: s.terminals.map(t => t.id === id ? { ...t, name } : t) })),
    'terminal/ended': ({ id, exitCode }) => useHostsStore.getState().terminals.find(t => t.id === id)?.end(exitCode),
    'terminal/write': ({ id, data }) => window.codegravity.terminalWrite(id, data),
    'terminal/show': ({ id, focus }) => {
      useEditorStore.setState({ terminalVisible: true, bottomView: `terminal:${id}` })
      if (focus) setTimeout(() => useHostsStore.getState().terminals.find(t => t.id === id)?.term.focus(), 100)
    },
    'terminal/close': ({ id }) => useHostsStore.getState().terminals.find(t => t.id === id)?.close(),

    'tree/changed': ({ id }) => update(s => ({ trees: { ...s.trees, [id]: (s.trees[id] ?? 0) + 1 } })),
    'output/show': ({ key, name, text, quiet }) => {
      update(s => ({ outputs: s.outputs.some(o => o.key === key) ? s.outputs.map(o => o.key === key ? { ...o, text } : o) : quiet ? s.outputs : [...s.outputs, { key, host: this, name, text }] }))
      if (!quiet) useEditorStore.setState({ bottomView: `output:${key}`, terminalVisible: true })
    },
    'output/append': ({ key, text }) => update(s => ({ outputs: s.outputs.map(o => o.key === key ? { ...o, text: (o.text + text).slice(-200000) } : o) })),
    'output/gone': ({ key }) => update(s => ({ outputs: s.outputs.filter(o => o.key !== key) })),
    'tree/text': ({ id, ...text }) => update(s => ({ treeTexts: { ...s.treeTexts, [id]: { ...s.treeTexts[id], ...text } } })),
    'view/description': ({ id, description }) => update(s => ({ treeTexts: { ...s.treeTexts, [id]: { ...s.treeTexts[id], description } } })),
    'tree/reveal': ({ id, keys, select, focus }) => { if (focus) showView(id, false); update(s => ({ reveals: { ...s.reveals, [id]: { keys, select, at: ++round } } })) }
  }

  private ask(kind: 'pick' | 'input', options: object) {
    return new Promise(resolve => {
      const key = `${this.key}:${++this.seq}`
      const answer = (value: any) => { update(s => ({ prompts: s.prompts.filter(p => p.key !== key) })); resolve(value) }
      update(s => ({ prompts: [...s.prompts, { key, kind, ...options, answer }] }))
    })
  }
}

type Listener = (host: ExtensionHost) => void
/** For those that keep something about each process, such as the debugger. */
export const startListeners: Listener[] = [], stopListeners: Listener[] = []

const without = <T,>(from: Record<string, T>, keys: string[]) => Object.fromEntries(Object.entries(from).filter(([key]) => !keys.includes(key)))
const upsert = <T extends { key: string; host: ExtensionHost }>(list: T[], item: T, keep: boolean) => {
  const mine = (x: T) => x.key === item.key && x.host === item.host
  return !keep ? list.filter(x => !mine(x)) : list.some(mine) ? list.map(x => mine(x) ? item : x) : [...list, item]
}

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
  for (const extension of allHosts().flatMap(h => h.extensions)) {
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

/** A command from anywhere: of the app, of the code editor or of an extension. */
export async function runForeign(id: string, args: any[] = []): Promise<{ found: boolean; result?: unknown }> {
  const s = useEditorStore.getState()
  const view = /^(.+)\.focus$/.exec(id)?.[1]
  if (view && showView(view)) return { found: true }
  const container = /^workbench\.view\.extension\.(.+)$/.exec(id)?.[1]
  if (container) {
    const first = allHosts().flatMap(h => h.extensions).flatMap(containersOf).find(c => c.key.endsWith(`/${container}`) && matches(c.when))?.views[0]
    return { found: !!first && showView(first.id) }
  }
  const active = activePath(), split = s.activePane === 'split'
  const own: Record<string, () => unknown> = {
    'workbench.action.files.save': () => active && s.saveFile(active),
    'workbench.action.files.saveAll': () => s.saveAll(),
    'workbench.action.closeActiveEditor': () => { if (active) s.requestClose([active], s.activePane) },
    'workbench.action.closeAllEditors': () => s.closeAllTabs(),
    'workbench.action.nextEditor': () => s.cycleEditor(1), 'workbench.action.previousEditor': () => s.cycleEditor(-1),
    'workbench.action.splitEditor': () => s.splitEditorRight(), 'workbench.action.splitEditorDown': () => s.splitEditorDown(),
    'workbench.action.focusFirstEditorGroup': () => s.setActivePane('primary'), 'workbench.action.focusNextGroup': () => { if (s.splitDirection !== 'none') s.setActivePane(split ? 'primary' : 'split') },
    'workbench.action.terminal.focus': () => s.setTerminalVisible(true),
    'workbench.action.terminal.toggleTerminal': () => s.toggleTerminal(),
    'workbench.action.toggleSidebarVisibility': () => s.setLeftPanel(s.leftPanel ? null : 'explorer'),
    'workbench.view.explorer': () => s.setLeftPanel('explorer'), 'workbench.files.action.focusFilesExplorer': () => s.setLeftPanel('explorer'),
    'workbench.view.search': () => s.setLeftPanel('search'), 'workbench.action.findInFiles': () => s.setLeftPanel('search'),
    'workbench.view.scm': () => s.setLeftPanel('git'), 'workbench.view.debug': () => s.setLeftPanel('debug'), 'workbench.view.testing.focus': () => s.setLeftPanel('tests'),
    'workbench.view.extensions': () => s.setLeftPanel('extensions'), 'workbench.extensions.search': () => s.setLeftPanel('extensions'),
    'workbench.extensions.installExtension': async () => typeof args[0] === 'string' && (await import('@/stores/installStore')).useInstallStore.getState().install(args[0], args[0]),
    'workbench.action.showCommands': () => useEditorStore.setState({ paletteOpen: true }),
    'workbench.action.tasks.runTask': () => useEditorStore.setState({ tasksOpen: true }), 'workbench.action.tasks.build': () => useEditorStore.setState({ tasksOpen: true }),
    'workbench.action.debug.start': async () => (await import('./debug')).startDebugging(), 'workbench.action.debug.run': async () => (await import('./debug')).startDebugging(true),
    'workbench.action.debug.stop': async () => (await import('./debug')).stopDebugging(), 'editor.debug.action.toggleBreakpoint': async () => (await import('./debug')).toggleAtCursor(),
    'workbench.action.reloadWindow': () => restartHosts(),
    'workbench.action.focusActiveEditorGroup': async () => (await import('@/lib/monacoRef')).editorAction('')
  }
  if (own[id]) return { found: true, result: await own[id]() }
  const owner = allHosts().find(h => h.has(id))
  if (owner) return { found: true, result: await owner.run(id, args, true) }
  // The code editor's own, such as "editor.action.formatDocument" or "cursorMove".
  if (!/^(workbench|vscode|notebook)\.|^_/.test(id) && await (await bridge()).runInEditor(id, args)) return { found: true }
  // Things of VS Code's window that have no equivalent here: nothing happens, as with an empty selection there.
  return { found: /^(workbench|editor|notebook|vscode|list|debug|testing|references|markdown|merge|git|search|explorer|_\w+)\b/.test(id) }
}

/** One that a menu, a key or the palette asks for. */
/** `from` is the extension that asks: some use commands that they register without declaring them. */
export function runAnywhere(id: string, args?: unknown[], from?: string) {
  // Without waiting for one of an extension: if it fails, its own process tells the user.
  const owner = allHosts().find(h => h.has(id))
  void (owner ? owner.run(id, args) : runForeign(id, args).then(r => r.found || !from ? undefined : hostOf(from)?.run(id, args))).catch(err => console.debug(id, err))
}

/** A command with its arguments, as extensions attach them to buttons and status items. */
export function runCommand(host: ExtensionHost, command: unknown) {
  if (typeof command === 'string') void host.run(command)
  else if (command && typeof command === 'object') { const { command: id, arguments: args } = command as { command: string; arguments?: unknown[] }; void host.run(id, args) }
}

export const extensionTerminalEnv = () => Object.assign({}, ...allHosts().map(h => h.terminalEnv)) as Record<string, string>

/** Extensions that must start with the window; the others wait until something of theirs is used. */
async function startsAtOnce(extension: InstalledExtension): Promise<boolean> {
  const events = extension.activationEvents
  if (events.some(e => e === '*' || e === 'onStartupFinished' || e.startsWith('onWebviewPanel:') || e.startsWith('onFileSystem:'))) return true
  const patterns = events.flatMap(e => e.startsWith('workspaceContains:') ? [e.slice(18)] : [])
  return patterns.length > 0 && folderHas(patterns)
}
/** Whether the open folder has a file like one of these. Looks in it and in the folders right inside: farther would take too long. */
async function folderHas(patterns: string[]): Promise<boolean> {
  const root = useSettingsStore.getState().workspacePath
  if (!root) return false
  const list = async (path: string) => { const res = await window.codegravity.fsReadDir(path).catch(() => null); return res?.success ? res.entries : [] }
  const top = await list(root), names = top.map(e => e.name)
  for (const folder of top.filter(e => e.isDirectory && !/^(node_modules|target|dist|build)$/.test(e.name)).slice(0, 40)) names.push(...(await list(folder.path)).map(e => `${folder.name}/${e.name}`))
  return patterns.some(p => names.some(n => globMatches(p.replace(/^\.\//, ''), n)))
}
const languageEvents = (extension: InstalledExtension) => extension.activationEvents.flatMap(e => e.startsWith('onLanguage:') ? [e.slice(11)] : e === 'onLanguage' ? ['*'] : [])

/** Those that need each other, or come in the same pack, run together: they use one another's functions. */
function groupsOf(extensions: InstalledExtension[]): InstalledExtension[][] {
  const groups = new Map(extensions.map(e => [e, [e]]))
  for (const e of extensions) for (const id of e.needs) {
    const other = extensions.find(o => same(o.id, id)), mine = groups.get(e)!, theirs = other && groups.get(other)!
    if (!theirs || theirs === mine) continue
    mine.push(...theirs)
    theirs.forEach(o => groups.set(o, mine))
  }
  return [...new Set(groups.values())]
}
const signature = (extensions: InstalledExtension[]) => extensions.map(e => `${e.id}@${e.version}`).sort().join()

/** Starts and stops what is needed for these to be the ones running. */
export async function setHosts(extensions: InstalledExtension[]) {
  const groups = new Map(groupsOf(extensions).map(g => [signature(g), g]))
  await Promise.all(allHosts().map(host => {
    if (groups.delete(signature(host.extensions))) return
    host.extensions.forEach(e => hosts.delete(e.id))
    return host.stop()
  }))
  for (const group of groups.values()) {
    // Another call may have started them while the ones before were ending.
    if (group.some(e => hosts.has(e.id))) continue
    const host = new ExtensionHost(group)
    group.forEach(e => hosts.set(e.id, host))
    for (const e of group) void startsAtOnce(e).then(now => { if (now && hosts.get(e.id) === host) void host.start(e.id) })
  }
  wakeByLanguage()
}
export async function stopHost(id: string) {
  const host = [...hosts].find(([key]) => same(key, id))?.[1]
  host?.extensions.forEach(e => hosts.delete(e.id))
  await host?.stop()
}
export async function restartHosts() {
  const extensions = allHosts().flatMap(h => h.extensions)
  await setHosts([])
  await setHosts(extensions)
}

function wakeByLanguage() {
  const { activeFilePath, splitActiveFilePath } = useEditorStore.getState()
  for (const path of [activeFilePath, splitActiveFilePath]) {
    if (!path || path.startsWith('webview:')) continue
    const language = languageIdOf(path)
    for (const host of allHosts()) for (const e of host.extensions) {
      const wanted = languageEvents(e)
      if (wanted.includes('*') || (language && wanted.includes(language))) void host.start(e.id)
    }
  }
}

/** Starts those that wait for one of these events, such as "onDebug". */
export const wake = (test: (event: string) => boolean) => Promise.all(allHosts().flatMap(h => h.extensions.filter(e => e.activationEvents.some(test)).map(e => h.start(e.id))))

/** The editors of their own that extensions have for a file. `byDefault`: only those that open it without asking. */
export function customEditorsOf(name: string, byDefault = false) {
  return allHosts().flatMap(h => h.extensions).flatMap(extension => [extension.contributes.customEditors ?? []].flat()
    .filter((c: any) => c?.viewType && (!byDefault || c.priority !== 'option') && [c.selector ?? []].flat().some((s: any) => s?.filenamePattern && globMatches(s.filenamePattern.split('/').pop(), name)))
    .map((c: any) => ({ extension, viewType: c.viewType as string, title: extension.text(c.displayName) })))
}
export async function openCustomEditor(path: string, viewType: string) {
  const extension = allHosts().flatMap(h => h.extensions).find(e => [e.contributes.customEditors ?? []].flat().some((c: any) => c.viewType === viewType))
  const host = extension && hostOf(extension.id)
  const open = useEditorStore.getState().openFiles.find(f => f.kind === 'webview' && f.source === path && f.diffOf === viewType)
  if (open) { showTab(open.path); return true }
  if (!host || !await host.start(extension.id)) return false
  const { handle } = await host.call('custom/open', { viewType, path, title: basename(path) })
  useEditorStore.getState().openFile({ path: `webview:${host.id}:${handle}`, name: basename(path), content: '', kind: 'webview', diffOf: viewType, source: path, isDirty: false })
  return true
}
saving.webview = async path => { const [, id, handle] = path.split(':'); return !!await hostOf(id)?.call('custom/save', { handle }).catch(() => false) }
/** What extensions do to a file before it's saved, such as giving it format. Waits a little, not forever. */
saving.before = async path => {
  await Promise.all(allHosts().filter(h => h.running).map(h => { h.sync(); return Promise.race([h.call('document/willSave', { path }).catch(() => {}), new Promise(r => setTimeout(r, 4000))]) }))
}

const each = (action: (host: ExtensionHost) => void) => allHosts().forEach(action)

let timer: ReturnType<typeof setTimeout> | undefined
let panelTabs = new Set<string>()
useEditorStore.subscribe((state, before) => {
  if (!hosts.size) return
  if (state.openFiles !== before.openFiles || state.activeFilePath !== before.activeFilePath || state.splitActiveFilePath !== before.splitActiveFilePath || state.activePane !== before.activePane) {
    const active = activePath(), file = state.openFiles.find(f => f.path === active)
    setContext({
      activeWebviewPanelId: file?.kind === 'webview' ? file.diffOf : undefined, isInDiffEditor: file?.kind === 'diff', activeEditorGroupEmpty: !file, inWelcome: false,
      activeEditor: file?.kind, editorIsOpen: !!file, resourceFilename: file && isDocument(file) ? file.name : undefined, resourcePath: file && isDocument(file) ? file.path : undefined,
      resourceExtname: file && isDocument(file) ? /\.[^.]*$/.exec(file.name)?.[0] : undefined, resourceLangId: file && isDocument(file) ? languageIdOf(file.path) : undefined, editorLangId: file && isDocument(file) ? languageIdOf(file.path) : undefined, resource: file?.source ?? (file && isDocument(file) ? file.path : undefined),
      resourceSet: !!file, isFileSystemResource: !!file && isDocument(file), editorReadonly: !!file?.readOnly, activeCustomEditorId: file?.source ? file.diffOf : '',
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
useLanguageStore.subscribe((state, before) => { if (state.chosen !== before.chosen) { for (const path of Object.keys(state.chosen)) if (state.chosen[path] !== before.chosen[path]) each(h => h.resend(path)); wakeByLanguage() } })
export const sendTheme = async () => { if (hosts.size) { const theme = await hostTheme(); each(h => h.theme(theme)) } }
export const tellAll = (method: string, params: object) => each(h => h.tell(method, params))

window.addEventListener('message', event => { if (event.data?.codegravity && event.source !== window) for (const host of allHosts()) if (host.fromPage(event)) return })
window.addEventListener('focus', () => tellAll('window', { focused: true }))
window.addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus()) tellAll('window', { focused: false }) }))

// An extension's page may take the keyboard when it finishes loading. Not from somebody who is writing: it goes back.
let writing = false, writingIn: HTMLElement | null = null
document.addEventListener('pointerdown', () => { writing = false }, true)
document.addEventListener('keydown', event => {
  const inCode = !!(event.target as HTMLElement).closest('.monaco-editor')
  writing = !event.ctrlKey && !event.altKey && !event.metaKey && (event.key.length === 1 || event.key === 'Backspace' || (event.key === 'Enter' && inCode))
}, true)
document.addEventListener('input', () => { writing = true }, true)
window.addEventListener('blur', () => {
  const page = document.activeElement
  if (page instanceof HTMLIFrameElement && writing && writingIn?.isConnected && !page.matches(':hover')) setTimeout(() => { page.blur(); writingIn?.focus() }) // Only once the page has it does taking it back also move the keys.
})
document.addEventListener('focusin', event => {
  const target = event.target as HTMLElement
  if (!(target instanceof HTMLIFrameElement)) writingIn = target
  const code = !!target.closest('.monaco-editor'), terminal = !!target.closest('.xterm'), input = /^(INPUT|TEXTAREA)$/.test(target.tagName)
  setContext({ editorFocus: code, editorTextFocus: code, textInputFocus: code || input, inputBoxFocus: !code && !terminal && input, terminalFocus: terminal, listFocus: false })
})
