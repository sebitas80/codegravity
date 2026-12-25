import * as monaco from 'monaco-editor'
import { create } from 'zustand'
import { useEditorStore } from '@/stores/editorStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { activeEditor } from '@/lib/monacoRef'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { basename, joinPath } from '@/utils/path'
import { translate } from '@/i18n/translate'
import { allHosts, openPath, startListeners, stopListeners, useHostsStore, wake, type ExtensionHost } from './host'
import { parseJsonc } from './json'
import { enabledExtensions, languageIdOf } from './languageIds'
import { setContext } from './when'

/** Debugging as the user sees it. The conversation with each debugger is in src-tauri/host/debug.cjs. */

export interface Breakpoint { path: string; line: number; enabled: boolean; condition?: string; hit?: string; log?: string; verified?: boolean }
export interface Frame { id: number; name: string; line: number; column: number; source?: { name?: string; path?: string; sourceReference?: number } }
export interface Variable { name: string; value: string; type?: string; variablesReference: number }
export interface Session {
  id: string; host: ExtensionHost; name: string; type: string; parent?: string; running: boolean; capabilities: any
  threads: { id: number; name: string }[]
  /** The thread that is paused, with what it was doing. */
  stopped: number | null; reason?: string; frames: Frame[]; frame: number; scopes: { name: string; variablesReference: number; expensive?: boolean }[]
  /** Changes at each stop: what was known of the variables no longer holds. */
  round: number
}
interface DebugState {
  breakpoints: Breakpoint[]
  sessions: Session[]
  active: string
  output: { id: number; text: string; kind: string }[]
  watches: string[]
  configurations: any[]
  chosen: string
}
const stored = (): Breakpoint[] => { try { return JSON.parse(localStorage.getItem('breakpoints') ?? '[]') } catch { return [] } }
export const useDebugStore = create<DebugState>(() => ({ breakpoints: stored(), sessions: [], active: '', output: [], watches: [], configurations: [], chosen: '' }))
const get = useDebugStore.getState, set = useDebugStore.setState
export const activeSession = (s = get()) => s.sessions.find(x => x.id === s.active)
let counter = 0

const debuggers = () => enabledExtensions().filter(e => e.code && [e.contributes.debuggers ?? []].flat().length)
export const canDebug = () => debuggers().length > 0
const hostFor = (type: string) => allHosts().find(h => h.extensions.some(e => [e.contributes.debuggers ?? []].flat().some((d: any) => d.type === type)))
const complain = (err: unknown) => {
  const key = `debug:${++counter}`, answer = () => useHostsStore.setState(s => ({ notices: s.notices.filter(n => n.key !== key) }))
  useHostsStore.setState(s => ({ notices: [...s.notices, { key, extension: translate('debug.title'), level: 'error', message: String((err as Error)?.message ?? err), modal: false, buttons: [], answer }] }))
}
const choose = (items: { label: string; description?: string }[], placeholder: string) => new Promise<number | null>(resolve => {
  const key = `debug:${++counter}`
  const answer = (value: number[] | null) => { useHostsStore.setState(s => ({ prompts: s.prompts.filter(p => p.key !== key) })); resolve(value?.[0] ?? null) }
  useHostsStore.setState(s => ({ prompts: [...s.prompts, { key, kind: 'pick', items, placeholder, answer }] }))
})
const askText = (placeholder: string, value = '') => new Promise<string | null>(resolve => {
  const key = `debug:${++counter}`
  const answer = (text: string | null) => { useHostsStore.setState(s => ({ prompts: s.prompts.filter(p => p.key !== key) })); resolve(text) }
  useHostsStore.setState(s => ({ prompts: [...s.prompts, { key, kind: 'input', placeholder, value, answer }] }))
})

// ───── Breakpoints ─────

function setBreakpoints(breakpoints: Breakpoint[]) {
  set({ breakpoints })
  localStorage.setItem('breakpoints', JSON.stringify(breakpoints.map(({ verified, ...b }) => b)))
  allHosts().forEach(tellBreakpoints)
  drawAll()
}
const tellBreakpoints = (host: ExtensionHost) => host.tell('debug/breakpoints', { items: get().breakpoints })
export function toggleBreakpoint(path: string, line: number) {
  const { breakpoints } = get()
  setBreakpoints(breakpoints.some(b => b.path === path && b.line === line) ? breakpoints.filter(b => b.path !== path || b.line !== line) : [...breakpoints, { path, line, enabled: true }])
}
export const changeBreakpoint = (b: Breakpoint, change: Partial<Breakpoint> | null) => setBreakpoints(get().breakpoints.flatMap(x => x.path !== b.path || x.line !== b.line ? [x] : change ? [{ ...x, ...change }] : []))
export async function editCondition(b: Breakpoint) { const text = await askText(translate('debug.condition'), b.condition); if (text !== null) changeBreakpoint(b, { condition: text || undefined }) }
export function toggleAtCursor() {
  const editor = activeEditor(), path = useEditorStore.getState().openFiles.find(f => f.path === (useEditorStore.getState().activePane === 'split' ? useEditorStore.getState().splitActiveFilePath : useEditorStore.getState().activeFilePath))?.path
  const at = editor?.getPosition()
  if (path && at) toggleBreakpoint(path, at.lineNumber - 1)
}

const drawn = new Map<monaco.editor.ITextModel, { points: string[]; stop: string[]; lines: Breakpoint[] }>()
const modelAt = (path: string) => monaco.editor.getModel(monaco.Uri.file(path))
function draw(model: monaco.editor.ITextModel) {
  const key = model.uri.toString(), before = drawn.get(model) ?? { points: [], stop: [], lines: [] }
  const mine = get().breakpoints.filter(b => monaco.Uri.file(b.path).toString() === key), session = activeSession(), frame = session?.stopped != null ? session.frames[session.frame] : undefined
  const here = frame?.source?.path && monaco.Uri.file(openPath(frame.source.path) ?? frame.source.path).toString() === key
  const line = (n: number, options: monaco.editor.IModelDecorationOptions) => ({ range: new monaco.Range(n, 1, n, 1), options: { stickiness: 1, ...options } })
  drawn.set(model, {
    lines: mine,
    points: model.deltaDecorations(before.points, mine.map(b => line(b.line + 1, { glyphMarginClassName: `debug-point codicon codicon-${b.log ? 'debug-breakpoint-log' : b.condition ? 'debug-breakpoint-conditional' : 'debug-breakpoint'}${!b.enabled || (session && b.verified === false) ? ' debug-point-off' : ''}`, glyphMarginHoverMessage: b.condition ? { value: `\`${b.condition}\`` } : undefined }))),
    stop: model.deltaDecorations(before.stop, here ? [line(frame.line, { isWholeLine: true, className: 'debug-line', glyphMarginClassName: 'debug-arrow codicon codicon-debug-stackframe', zIndex: 10 })] : [])
  })
}
function drawAll() { for (const model of monaco.editor.getModels()) if (model.uri.scheme === 'file') draw(model) }
/** Lines move as the text above them changes. */
function follow(model: monaco.editor.ITextModel) {
  const known = drawn.get(model)
  if (!known?.lines.length) return
  const moved = known.lines.map((b, i) => ({ b, line: (model.getDecorationRange(known.points[i])?.startLineNumber ?? b.line + 1) - 1 }))
  if (moved.some(m => m.line !== m.b.line)) setBreakpoints(get().breakpoints.map(b => { const m = moved.find(x => x.b.path === b.path && x.b.line === b.line); return m ? { ...b, line: m.line } : b }).filter((b, i, all) => all.findIndex(x => x.path === b.path && x.line === b.line) === i))
}

// ───── Sessions ─────

const change = (id: string, values: Partial<Session> | ((s: Session) => Partial<Session>)) => set(s => ({ sessions: s.sessions.map(x => x.id === id ? { ...x, ...(typeof values === 'function' ? values(x) : values) } : x) }))
export const request = <T = any>(session: Session, command: string, args?: object) => session.host.call<T>('debug/request', { id: session.id, command, args })
const print = (text: string, kind = 'console') => set(s => ({ output: [...s.output, { id: ++counter, text, kind }].slice(-3000) }))
const tellContext = () => { const s = activeSession(); setContext({ inDebugMode: !!s, debugState: !s ? 'inactive' : s.stopped != null ? 'stopped' : 'running', debugType: s?.type, debugConfigurationType: s?.type, debuggersAvailable: canDebug() }); drawAll() }

export async function fromHost(host: ExtensionHost, name: string, p: any): Promise<unknown> {
  if (name === 'start') return typeof p.configuration === 'string' ? start((await launchFile()).find(c => c.name === p.configuration), p.noDebug) : start(p.configuration, p.noDebug)
  if (name === 'setBreakpoints') {
    const plain = (b: any): Breakpoint => ({ ...b, path: openPath(b.path) ?? b.path }), is = (a: Breakpoint) => (b: Breakpoint) => a.path === b.path && a.line === b.line
    const removed = (p.remove ?? []).filter((b: any) => b.path).map(plain), added = (p.add ?? []).filter((b: any) => b.path).map(plain)
    setBreakpoints([...get().breakpoints.filter(b => ![...removed, ...added].some(is(b))), ...added])
  }
  if (name === 'verified') {
    const lines = new Map<number, boolean>(p.lines.map((l: any) => [l.line, l.verified])), path = openPath(p.path) ?? p.path
    set(s => ({ breakpoints: s.breakpoints.map(b => b.path === path && lines.has(b.line) ? { ...b, verified: lines.get(b.line) } : b) }))
    drawAll()
  }
  if (name === 'session') {
    if (p.ended) set(s => { const sessions = s.sessions.filter(x => x.id !== p.id); return { sessions, active: s.active === p.id ? sessions.at(-1)?.id ?? '' : s.active, breakpoints: s.breakpoints.map(({ verified, ...b }) => b) } })
    else if (p.running) change(p.id, { running: true, capabilities: p.capabilities })
    else {
      set(s => ({ sessions: [...s.sessions, { id: p.id, host, name: p.name, type: p.type, parent: p.parent, running: false, capabilities: {}, threads: [], stopped: null, frames: [], frame: 0, scopes: [], round: 0 }], active: p.id, output: s.sessions.length ? s.output : [] }))
      useEditorStore.setState({ leftPanel: 'debug', bottomView: 'debug-console', terminalVisible: true })
    }
    tellContext()
  }
  if (name === 'event') await onEvent(p.id, p.event, p.body)
  return undefined
}

async function onEvent(id: string, event: string, body: any) {
  if (event === 'output') { if (body.category !== 'telemetry') print(body.output ?? '', body.category ?? 'console'); return }
  const session = get().sessions.find(s => s.id === id)
  if (!session) return
  if (event === 'continued') change(id, { stopped: null, frames: [], scopes: [] })
  if (event === 'thread' && body.reason === 'exited') change(id, s => ({ threads: s.threads.filter(t => t.id !== body.threadId), ...(s.stopped === body.threadId && { stopped: null, frames: [], scopes: [] }) }))
  if (event === 'stopped') {
    const { threads = [] } = await request(session, 'threads').catch(() => ({ threads: [] })), thread = body.threadId ?? threads[0]?.id
    set({ active: id })
    change(id, s => ({ threads, stopped: thread, reason: body.description ?? body.text ?? body.reason, round: s.round + 1 }))
    if (body.reason === 'exception' && body.text) print(body.text + '\n', 'stderr')
    await pickThread(id, thread)
  }
  tellContext()
}
export async function pickThread(id: string, thread: number) {
  const session = get().sessions.find(s => s.id === id)
  if (!session) return
  const { stackFrames = [] } = await request(session, 'stackTrace', { threadId: thread, startFrame: 0, levels: 50 }).catch(() => ({ stackFrames: [] }))
  change(id, { stopped: thread, frames: stackFrames })
  await pickFrame(id, Math.max(0, stackFrames.findIndex((f: Frame) => f.source?.path)))
}
export async function pickFrame(id: string, frame: number) {
  const session = get().sessions.find(s => s.id === id), at = session?.frames[frame]
  if (!session || !at) return
  change(id, { frame, scopes: [] })
  set({ active: id })
  void request(session, 'scopes', { frameId: at.id }).then(r => change(id, { scopes: r.scopes ?? [] })).catch(() => {})
  if (at.source?.path && !at.source.sourceReference) {
    const path = openPath(at.source.path) ?? at.source.path
    await openFileInEditor(path, basename(path))
    useEditorStore.getState().setPendingReveal({ path: openPath(path) ?? path, line: at.line, column: Math.max(0, at.column - 1), length: 0 })
  } else if (at.source?.sourceReference) {
    const { content = '' } = await request(session, 'source', { source: at.source, sourceReference: at.source.sourceReference }).catch(() => ({}))
    useEditorStore.getState().openFile({ path: `debug-source:${id}:${at.source.sourceReference}`, name: at.source.name ?? 'source', content, kind: 'text', readOnly: true, isDirty: false })
  }
  setTimeout(drawAll, 200)
}
export const variablesOf = (session: Session, reference: number) => request<{ variables?: Variable[] }>(session, 'variables', { variablesReference: reference }).then(r => r.variables ?? []).catch(() => [])
export async function evaluate(expression: string, context: 'repl' | 'watch' | 'hover'): Promise<Variable | null> {
  const session = activeSession()
  if (!session) return null
  const frameId = session.stopped != null ? session.frames[session.frame]?.id : undefined
  try { const r = await request(session, 'evaluate', { expression, frameId, context }); return { name: expression, value: r.result, type: r.type, variablesReference: r.variablesReference ?? 0 } } catch (err: any) { return context === 'hover' ? null : { name: expression, value: String(err.message), type: 'error', variablesReference: 0 } }
}
export async function runInConsole(text: string) { print(`› ${text}\n`, 'input'); const r = await evaluate(text, 'repl'); if (r) print(`${r.value}\n`, r.type === 'error' ? 'stderr' : 'console') }

export function step(command: 'continue' | 'pause' | 'next' | 'stepIn' | 'stepOut') {
  const session = activeSession()
  if (!session) return
  const threadId = session.stopped ?? session.threads[0]?.id ?? 0
  void request(session, command, { threadId }).then(() => { if (command !== 'pause' && activeSession()?.round === session.round) { change(session.id, { stopped: null, frames: [], scopes: [] }); tellContext() } }).catch(complain)
}
export function stopDebugging() { const { sessions } = get(); for (const s of sessions.filter(x => !sessions.some(p => p.id === x.parent))) void s.host.call('debug/stop', { id: s.id }).catch(() => {}) }

// ───── Starting ─────

let inputs: unknown[] = []
export async function launchFile(): Promise<any[]> {
  const root = useSettingsStore.getState().workspacePath
  let configurations: any[] = []
  if (root) try {
    const res = await window.codegravity.fsReadFile(joinPath(joinPath(root, '.vscode'), 'launch.json'))
    if (res.success) { const json = parseJsonc(res.content); configurations = (json.configurations ?? []).filter((c: any) => c?.name && c.type); inputs = json.inputs ?? []; compounds = json.compounds ?? [] }
  } catch (err) { complain(err) }
  set(s => ({ configurations: [...configurations, ...compounds.map(c => ({ ...c, compound: true }))], chosen: configurations.some(c => c.name === s.chosen) || compounds.some(c => c.name === s.chosen) ? s.chosen : configurations[0]?.name ?? '' }))
  return configurations
}
let compounds: any[] = []

async function start(configuration: any, noDebug = false): Promise<boolean> {
  if (!configuration) return false
  await useEditorStore.getState().saveAll()
  const { type } = configuration
  await wake(e => e === 'onDebug' || e === `onDebugResolve:${type}` || e === `onDebugAdapterProtocolTracker:${type}` || e === `onDebugDynamicConfigurations:${type}`)
  const host = hostFor(type), owner = host?.extensions.find(e => [e.contributes.debuggers ?? []].flat().some((d: any) => d.type === type))
  if (!host || !owner) { complain(`${translate('debug.none')} (${type})`); return false }
  if (!await host.start(owner.id)) return false
  host.sync()
  return !!await host.call('debug/start', { configuration, inputs, noDebug })
}

/** F5: what is chosen from launch.json or, without one, what the extensions offer for the open file. */
export async function startDebugging(noDebug = false) {
  const session = activeSession()
  if (session) { if (session.stopped != null) step('continue'); return }
  const written = await launchFile(), { chosen } = get(), compound = compounds.find(c => c.name === chosen)
  try {
    if (compound) { await Promise.all(written.filter(c => compound.configurations?.some((n: any) => (n.name ?? n) === c.name)).map(c => start(c, noDebug))); return }
    if (written.length) { await start(written.find(c => c.name === chosen) ?? written[0], noDebug); return }
    const types = debuggers().flatMap(e => [e.contributes.debuggers].flat().filter((d: any) => d.label && !d.deprecated).map((d: any) => ({ type: d.type as string, label: e.text(d.label), extension: e.name, languages: [d.languages ?? []].flat() as string[] })))
    if (!types.length) { complain(translate('debug.none')); return }
    const { activeFilePath } = useEditorStore.getState(), language = activeFilePath ? languageIdOf(activeFilePath) : undefined
    const fitting = types.filter(t => language && t.languages.includes(language)), list = fitting.length ? fitting : types
    const which = list.length === 1 ? 0 : await choose(list.map(t => ({ label: t.label, description: t.extension })), translate('debug.choose'))
    if (which === null) return
    const { type } = list[which]
    await wake(e => e === 'onDebug' || e === `onDebugInitialConfigurations` || e === `onDebugDynamicConfigurations:${type}` || e === `onDebugResolve:${type}`)
    const host = hostFor(type)!
    await host.start(host.extensions.find(e => [e.contributes.debuggers ?? []].flat().some((d: any) => d.type === type))!.id)
    const offered = (await host.call<any[]>('debug/configurations', { type })).filter(c => c?.type)
    // An empty one is how VS Code asks for "whatever is open", and many know what to do with it.
    const index = offered.length > 1 ? await choose(offered.map(c => ({ label: c.name ?? c.type, description: c.request })), translate('debug.choose')) : 0
    if (index !== null) await start(offered[index] ?? { type, name: list[which].label, request: 'launch', program: '${file}' }, noDebug)
  } catch (err) { complain(err) }
}
/** For F5: whether there is something of an extension to start for what is open. */
export async function debugOrNot(noDebug: boolean): Promise<boolean> {
  const path = useEditorStore.getState().activeFilePath, language = path ? languageIdOf(path) : undefined
  const fits = debuggers().some(e => [e.contributes.debuggers].flat().some((d: any) => language && [d.languages ?? []].flat().includes(language)))
  if (!activeSession() && !fits && !(await launchFile()).length) return false
  await startDebugging(noDebug)
  return true
}
export async function openLaunchFile() {
  const root = useSettingsStore.getState().workspacePath, path = joinPath(joinPath(root, '.vscode'), 'launch.json')
  if (!root) return
  if (!(await window.codegravity.fsReadFile(path)).success) {
    await window.codegravity.fsCreateDir(joinPath(root, '.vscode'))
    const first = debuggers().flatMap(e => [e.contributes.debuggers].flat()).filter((d: any) => d.label).slice(0, 6).flatMap((d: any) => Array.isArray(d.initialConfigurations) && d.initialConfigurations.length ? d.initialConfigurations.slice(0, 1) : [{ type: d.type, request: 'launch', name: d.type, program: '${file}' }])
    await window.codegravity.fsWriteFile(path, JSON.stringify({ version: '0.2.0', configurations: first }, null, 2))
  }
  await openFileInEditor(path, 'launch.json')
}

let started = false
/** Called once, when the code editor loads. */
export function startDebugger() {
  if (started) return
  started = true
  monaco.editor.onDidCreateEditor(created => {
    const editor = created as monaco.editor.IStandaloneCodeEditor
    editor.onMouseDown?.(e => {
      const model = editor.getModel(), path = model && useEditorStore.getState().openFiles.find(f => f.kind === 'text' && !f.readOnly && monaco.Uri.file(f.path).toString() === model.uri.toString())?.path
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || !path || !e.target.position || e.event.rightButton || !(canDebug() || get().breakpoints.length)) return
      toggleBreakpoint(path, e.target.position.lineNumber - 1)
    })
  })
  monaco.editor.onDidCreateModel(model => { setTimeout(() => { if (!model.isDisposed() && model.uri.scheme === 'file') draw(model) }); model.onDidChangeContent(() => follow(model)); model.onWillDispose(() => drawn.delete(model)) })
  monaco.languages.registerHoverProvider('*', { async provideHover(model, position) {
    if (activeSession()?.stopped == null) return null
    // The whole of "a.b.c" up to the word under the mouse.
    const word = model.getWordAtPosition(position)
    if (!word) return null
    const before = /[\w$.\]\[]*$/.exec(model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1))?.[0] ?? ''
    const found = await evaluate(before + word.word, 'hover')
    return found && { range: new monaco.Range(position.lineNumber, word.startColumn - before.length, position.lineNumber, word.endColumn), contents: [{ value: '```\n' + found.value.slice(0, 2000) + '\n```' }] }
  } })
  startListeners.push(tellBreakpoints)
  stopListeners.push(host => { set(s => ({ sessions: s.sessions.filter(x => x.host !== host) })); tellContext() })
  allHosts().forEach(tellBreakpoints)
  useExtensionsStore.subscribe((s, before) => { if (s.installed !== before.installed) tellContext() })
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || !/^F(5|9|10|11)$/.test(e.key) || !canDebug()) return
    const inside = !!activeSession(), run: Record<string, (() => void) | false> = {
      // F5 alone is one of the app's own (MenuBar).
      F5: e.shiftKey && inside && stopDebugging, F9: () => toggleAtCursor(), F10: inside && (() => step('next')), F11: inside && (() => step(e.shiftKey ? 'stepOut' : 'stepIn'))
    }
    const action = run[e.key]
    if (!action) return
    e.preventDefault(); e.stopPropagation()
    action()
  }, true)
}
