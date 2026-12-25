// Debugging: starts the debug adapter that an extension brings and speaks its protocol with it.
// The app shows what happens and asks for the rest (src/stores/debugStore.ts).
'use strict'
const { spawn } = require('child_process')
const net = require('net')
const os = require('os')
const path = require('path')

module.exports = h => {
  const { tell, call, handlers, log, commands, docKey, realPath, classes, exts, Disposable, EventEmitter, Uri, Position, Range, never, noToken, workspace, window, root } = h
  const ev = Object.fromEntries(['start', 'end', 'active', 'custom', 'breakpoints'].map(n => [n, new EventEmitter()]))
  const configurationProviders = [], adapterFactories = new Map(), trackerFactories = [], sessions = new Map()
  let active, next = 0, breakpoints = []

  // ───── The adapter: a program, a port or an object of the extension ─────

  /** Messages framed by "Content-Length", as in language servers. */
  function framed(input, output, receive) {
    let data = Buffer.alloc(0)
    input.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      for (;;) {
        const head = data.indexOf('\r\n\r\n')
        if (head < 0) return
        const length = Number(/content-length: *(\d+)/i.exec(data.subarray(0, head).toString())?.[1])
        if (!length) { data = data.subarray(head + 4); continue }
        if (data.length < head + 4 + length) return
        const body = data.subarray(head + 4, head + 4 + length).toString()
        data = data.subarray(head + 4 + length)
        try { receive(JSON.parse(body)) } catch (err) { log(err?.stack ?? err) }
      }
    })
    return message => { const body = Buffer.from(JSON.stringify(message)); output.write(`Content-Length: ${body.length}\r\n\r\n`); output.write(body) }
  }

  async function connect(descriptor, receive, ended) {
    if (descriptor.implementation) {
      const adapter = descriptor.implementation
      adapter.onDidSendMessage(receive)
      return { send: m => adapter.handleMessage(m), close: () => adapter.dispose?.() }
    }
    if (descriptor.command) {
      const { command, args = [], options = {} } = descriptor
      const child = spawn(command, args, { cwd: options.cwd ?? root(), env: { ...process.env, ...options.env }, windowsHide: true, shell: /\.(cmd|bat)$/i.test(command) })
      child.stderr.on('data', d => log(`[adapter] ${d}`))
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
      child.on('exit', ended)
      child.stdin.on('error', () => {})
      return { send: framed(child.stdout, child.stdin, receive), close: () => { child.kill() } }
    }
    const target = descriptor.path ? { path: descriptor.path } : { port: descriptor.port, host: descriptor.host || '127.0.0.1' }
    const socket = net.connect(target)
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
    socket.on('error', err => log(err.message)); socket.on('close', ended)
    return { send: framed(socket, socket, receive), close: () => socket.end() }
  }

  /** The program written in the extension's package.json, which may be a script for Node. */
  function declaredAdapter(type) {
    for (const ext of exts.values()) for (const d of ext.manifest.contributes?.debuggers ?? []) {
      if (d.type !== type) continue
      const system = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform]
      const own = { ...d, ...(process.platform === 'win32' ? d.win : undefined), ...d[system] }
      if (!own.program) return undefined
      const program = path.resolve(ext.path, own.program), args = [...own.args ?? []]
      const runtime = own.runtime === 'node' || (!own.runtime && /\.[cm]?js$/.test(program)) ? process.execPath : own.runtime && /[\\/]/.test(own.runtime) ? path.resolve(ext.path, own.runtime) : own.runtime
      return new classes.DebugAdapterExecutable(runtime ?? program, runtime ? [...own.runtimeArgs ?? [], program, ...args] : args)
    }
  }

  // ───── A session ─────

  async function run(folder, configuration, { parent, noDebug } = {}) {
    const id = `debug-${process.pid}-${++next}`, pending = new Map()
    let seq = 0, link, over = false, capabilities = {}
    const request = (command, args) => new Promise((resolve, reject) => {
      const number = ++seq
      if (over) return reject(new Error('The session has ended'))
      pending.set(number, { resolve, reject })
      send({ seq: number, type: 'request', command, arguments: args })
    })
    const session = {
      id, type: configuration.type, name: configuration.name, configuration, workspaceFolder: folder, parentSession: parent,
      customRequest: request, getDebugProtocolBreakpoint: async breakpoint => state.verified.get(breakpoint.id)
    }
    const state = { session, request, parent, verified: new Map(), stop: async () => { if (over || state.stopping) return; state.stopping = true; await Promise.race([request('disconnect', { terminateDebuggee: configuration.request !== 'attach', restart: false }).catch(() => {}), new Promise(r => setTimeout(r, 2000))]); finish() } }
    const trackers = (await Promise.all(trackerFactories.filter(t => t.type === '*' || t.type === configuration.type).map(t => t.factory.createDebugAdapterTracker(session)))).filter(Boolean)
    const each = (name, ...args) => trackers.forEach(t => { try { t[name]?.(...args) } catch (err) { log(err?.stack ?? err) } })
    const send = message => { each('onWillReceiveMessage', message); link.send(message) }
    function finish() {
      if (over) return
      over = true
      pending.forEach(p => p.reject(new Error('The session has ended')))
      each('onWillStopSession')
      link?.close()
      each('onExit', undefined, undefined)
      sessions.delete(id)
      if (active === session) { active = parent && sessions.has(parent.id) ? parent : [...sessions.values()].at(-1)?.session; ev.active.fire(active) }
      tell('debug/session', { id, ended: true })
      ev.end.fire(session)
      for (const s of [...sessions.values()]) if (s.parent === session) void s.stop()
      void afterwards()
    }
    const afterwards = async () => { if (configuration.postDebugTask) await h.runTaskByName(configuration.postDebugTask).catch(err => log(err?.message ?? err)) }

    async function received(message) {
      each('onDidSendMessage', message)
      if (message.type === 'response') {
        const p = pending.get(message.request_seq)
        pending.delete(message.request_seq)
        if (message.success) p?.resolve(message.body)
        else p?.reject(new Error(reason(message)))
        return
      }
      if (message.type === 'request') {
        const respond = (success, body, text) => send({ seq: ++seq, type: 'response', request_seq: message.seq, command: message.command, success, body, message: text })
        try {
          if (message.command === 'runInTerminal') {
            const { args, cwd, env, title } = message.arguments
            const terminal = h.createTerminal({ name: title || configuration.name || 'Debug', cwd, env: env ?? {}, shellPath: args[0], shellArgs: args.slice(1), keep: true })
            terminal.show()
            respond(true, { shellProcessId: await terminal.processId })
          } else if (message.command === 'startDebugging') {
            const { configuration: child, request: kind } = message.arguments
            void run(folder, { type: configuration.type, name: child.name ?? configuration.name, request: kind, ...child }, { parent: session, noDebug }).catch(failed)
            respond(true)
          } else respond(false, undefined, 'unsupported')
        } catch (err) { respond(false, undefined, String(err?.message ?? err)) }
        return
      }
      const { event, body = {} } = message
      if (event === 'initialized') await configure().catch(err => log(err?.stack ?? err))
      else if (event === 'capabilities') Object.assign(capabilities, body.capabilities)
      else if (event === 'terminated') { if (body.restart) { finish(); await run(folder, { ...configuration, __restart: body.restart }, { parent, noDebug }) } else await state.stop() }
      else if (/^(stopped|continued|exited|output|thread|process|breakpoint|module|invalidated|loadedSource|progress\w+)$/.test(event)) {
        if (event === 'stopped' && active !== session) { active = session; ev.active.fire(session) }
        tell('debug/event', { id, event, body })
      } else ev.custom.fire({ session, event, body })
    }
    async function configure() {
      if (!noDebug) {
        for (const file of new Set(breakpoints.filter(b => b.location).map(b => docKey(b.location.uri)))) await setBreakpoints(state, file)
        const functions = breakpoints.filter(b => b.functionName && b.enabled)
        if (functions.length && capabilities.supportsFunctionBreakpoints) await request('setFunctionBreakpoints', { breakpoints: functions.map(b => ({ name: b.functionName, condition: b.condition })) }).catch(() => {})
        const filters = (capabilities.exceptionBreakpointFilters ?? []).filter(f => f.default).map(f => f.filter)
        if (capabilities.exceptionBreakpointFilters) await request('setExceptionBreakpoints', { filters }).catch(() => {})
      }
      if (capabilities.supportsConfigurationDoneRequest) await request('configurationDone', {}).catch(err => log(err.message))
    }

    each('onWillStartSession')
    const executable = declaredAdapter(configuration.type), factory = adapterFactories.get(configuration.type)
    const descriptor = configuration.debugServer ? new classes.DebugAdapterServer(configuration.debugServer) : factory ? await factory.createDebugAdapterDescriptor(session, executable) : executable
    if (!descriptor) throw new Error(`No debug adapter for "${configuration.type}"`)
    link = await connect(descriptor, m => void received(m), finish)
    sessions.set(id, state)
    tell('debug/session', { id, name: configuration.name, type: configuration.type, parent: parent?.id })
    try {
      Object.assign(capabilities, await request('initialize', { clientID: 'vscode', clientName: 'CodeGravity', adapterID: configuration.type, pathFormat: 'path', linesStartAt1: true, columnsStartAt1: true, supportsVariableType: true, supportsVariablePaging: false, supportsRunInTerminalRequest: true, supportsStartDebuggingRequest: true, supportsProgressReporting: false, supportsInvalidatedEvent: true, supportsANSIStyling: false, locale: h.env.language }))
      state.capabilities = capabilities
      active = session
      ev.start.fire(session); ev.active.fire(session)
      const { ...args } = configuration
      await request(configuration.request === 'attach' ? 'attach' : 'launch', { ...args, noDebug: noDebug || undefined, __sessionId: id })
      tell('debug/session', { id, running: true, capabilities })
    } catch (err) { if (!over) { failed(err); await state.stop() } }
    return true
  }
  const reason = message => { const e = message.body?.error; return e?.format ? e.format.replace(/\{(\w+)\}/g, (all, k) => e.variables?.[k] ?? all) : message.message ?? `${message.command} failed` }
  const failed = err => { log(err?.stack ?? err); void window.showErrorMessage(String(err?.message ?? err)) }

  // ───── Breakpoints ─────

  async function setBreakpoints(state, key) {
    const mine = breakpoints.filter(b => b.location && docKey(b.location.uri) === key && b.enabled), file = mine[0]?.location.uri ?? Uri.file(key.replace(/^file:/, ''))
    const items = mine.map(b => ({ line: b.location.range.start.line + 1, column: b.location.range.start.character ? b.location.range.start.character + 1 : undefined, condition: b.condition, hitCondition: b.hitCondition, logMessage: b.logMessage }))
    const answer = await state.request('setBreakpoints', { source: { name: path.basename(file.fsPath), path: realPath(file) }, breakpoints: items, lines: items.map(i => i.line), sourceModified: false }).catch(err => { log(err.message) })
    mine.forEach((b, i) => { if (answer?.breakpoints?.[i]) state.verified.set(b.id, answer.breakpoints[i]) })
    if (answer) tell('debug/verified', { id: state.session.id, path: realPath(file), lines: mine.map((b, i) => ({ line: b.location.range.start.line, verified: !!answer.breakpoints?.[i]?.verified })) })
  }
  const same = (a, b) => ['enabled', 'condition', 'hitCondition', 'logMessage'].every(k => (a[k] || undefined) === (b[k] || undefined))
  const nameOf = b => b.location ? `${docKey(b.location.uri)}:${b.location.range.start.line}` : `${b.functionName}()`
  /** The app's list, whole, each time it changes. */
  handlers['debug/breakpoints'] = async ({ items }) => {
    const before = new Map(breakpoints.map(b => [nameOf(b), b])), added = [], changed = []
    breakpoints = items.map(i => {
      const made = i.name ? new classes.FunctionBreakpoint(i.name, i.enabled, i.condition, i.hit) : new classes.SourceBreakpoint(new classes.Location(Uri.file(i.path), new Position(i.line, 0)), i.enabled, i.condition, i.hit, i.log)
      const old = before.get(nameOf(made))
      before.delete(nameOf(made))
      if (!old) { added.push(made); return made }
      if (!same(old, made)) { Object.assign(old, { enabled: made.enabled, condition: made.condition, hitCondition: made.hitCondition, logMessage: made.logMessage }); changed.push(old) }
      return old
    })
    const removed = [...before.values()], touched = [...added, ...changed, ...removed]
    if (!touched.length) return
    ev.breakpoints.fire({ added, removed, changed })
    for (const state of sessions.values()) if (state.capabilities) for (const key of new Set(touched.filter(b => b.location).map(b => docKey(b.location.uri)))) await setBreakpoints(state, key)
  }
  const plain = b => b.location ? { path: realPath(b.location.uri), line: b.location.range.start.line, enabled: b.enabled, condition: b.condition, hit: b.hitCondition, log: b.logMessage } : { name: b.functionName, enabled: b.enabled, condition: b.condition }

  // ───── Configurations ─────

  /** What "${…}" stands for in a launch.json. */
  async function replaceVariables(value, folder, inputs, type) {
    if (typeof value === 'string') {
      let out = '', last = 0
      for (const m of value.matchAll(/\$\{([^}]+)\}/g)) { const found = await variable(m[1], folder, inputs, type); out += value.slice(last, m.index) + (found ?? m[0]); last = m.index + m[0].length }
      return out + value.slice(last)
    }
    if (Array.isArray(value)) return Promise.all(value.map(v => replaceVariables(v, folder, inputs, type)))
    if (!value || typeof value !== 'object') return value
    const copy = {}
    // One after another: some ask the user.
    for (const [k, v] of Object.entries(value)) copy[k] = await replaceVariables(v, folder, inputs, type)
    return copy
  }
  class Abandoned extends Error {}
  async function variable(name, folder, inputs, type) {
    const base = folder?.uri.fsPath ?? root() ?? '', file = h.editor?.document.uri.fsPath ?? '', [kind, ...rest] = name.split(':'), arg = rest.join(':')
    const { dir, base: basename, name: bare, ext } = path.parse(file)
    const values = {
      workspaceFolder: base, workspaceRoot: base, workspaceFolderBasename: path.basename(base), cwd: base, file, fileWorkspaceFolder: base, relativeFile: path.relative(base, file), relativeFileDirname: path.relative(base, dir) || '.', fileBasename: basename, fileBasenameNoExtension: bare, fileDirname: dir, fileDirnameBasename: path.basename(dir), fileExtname: ext,
      lineNumber: String((h.editor?.selection.active.line ?? 0) + 1), columnNumber: String((h.editor?.selection.active.character ?? 0) + 1), selectedText: h.editor?.document.getText(h.editor.selection) ?? '', execPath: process.execPath, pathSeparator: path.sep, '/': path.sep, userHome: os.homedir(), defaultBuildTask: ''
    }
    if (name in values) return values[name]
    if (kind === 'workspaceFolder') return base
    if (kind === 'env') return process.env[arg] ?? ''
    if (kind === 'config') { const v = h.getConfiguration().get(arg); return v === undefined ? '' : String(v) }
    if (kind === 'command') {
      const alias = [...exts.values()].flatMap(e => e.manifest.contributes?.debuggers ?? []).find(d => d.type === type)?.variables?.[arg]
      const answer = await commands.executeCommand(alias ?? arg, {})
      if (answer === undefined || answer === null) throw new Abandoned()
      return String(answer)
    }
    if (kind === 'input') {
      const input = inputs?.find(i => i.id === arg)
      if (!input) return undefined
      const chosen = input.type === 'pickString' ? await window.showQuickPick(input.options.map(o => typeof o === 'string' ? o : { ...o, label: o.label ?? o.value }), { placeHolder: input.description }) : input.type === 'command' ? await commands.executeCommand(input.command, input.args) : await window.showInputBox({ prompt: input.description, value: input.default, password: input.password })
      if (chosen === undefined) throw new Abandoned()
      return String(chosen?.value ?? chosen)
    }
  }
  h.replaceVariables = replaceVariables

  async function start(folder, configuration, options = {}) {
    folder ??= workspace.workspaceFolders?.[0]
    const { type } = configuration
    for (const step of ['resolveDebugConfiguration', 'resolveDebugConfigurationWithSubstitutedVariables']) {
      // Providers may change the type, and then those of the new one have their say.
      for (const { type: of, provider } of [...configurationProviders]) {
        if (!provider[step] || (of !== '*' && of !== configuration.type)) continue
        const resolved = await provider[step](folder, configuration, noToken())
        if (!resolved) return false
        configuration = resolved
      }
      if (step === 'resolveDebugConfiguration') { try { configuration = await replaceVariables(configuration, folder, options.inputs, type) } catch (err) { if (err instanceof Abandoned) return false; throw err } }
    }
    if (!configuration.request) throw new Error(`No configuration for "${configuration.type ?? type}"`)
    if (configuration.preLaunchTask) { const code = await h.runTaskByName(configuration.preLaunchTask); if (code) { const go = await window.showErrorMessage(`${typeof configuration.preLaunchTask === 'string' ? configuration.preLaunchTask : 'preLaunchTask'}: ${code}`, { modal: true }, '▶'); if (!go) return false } }
    return run(folder, { name: configuration.type, ...configuration }, options)
  }
  handlers['debug/start'] = async ({ configuration, inputs, noDebug }) => { try { return await start(undefined, configuration, { inputs, noDebug }) } catch (err) { failed(err); return false } }
  /** The configurations an extension offers for this folder, to fill a launch.json or to choose from. */
  handlers['debug/configurations'] = async ({ type }) => {
    const folder = workspace.workspaceFolders?.[0], found = []
    for (const p of configurationProviders) if (p.type === type && p.provider.provideDebugConfigurations) found.push(...await Promise.resolve(p.provider.provideDebugConfigurations(folder, noToken())).catch(err => { log(err?.stack ?? err); return [] }) ?? [])
    if (!found.length) for (const e of exts.values()) for (const d of e.manifest.contributes?.debuggers ?? []) if (d.type === type) found.push(...typeof d.initialConfigurations === 'string' ? JSON.parse(await commands.executeCommand(d.initialConfigurations) ?? '{}').configurations ?? [] : d.initialConfigurations ?? [])
    return found
  }
  handlers['debug/request'] = ({ id, command, args }) => { const s = sessions.get(id); if (!s) throw new Error('The session has ended'); return s.request(command, args) }
  handlers['debug/stop'] = ({ id }) => sessions.get(id)?.stop()

  h.debug = {
    get activeDebugSession() { return active }, get breakpoints() { return [...breakpoints] }, activeStackItem: undefined,
    activeDebugConsole: { append: text => tell('debug/event', { id: active?.id, event: 'output', body: { category: 'console', output: text } }), appendLine: text => h.debug.activeDebugConsole.append(text + '\n') },
    onDidStartDebugSession: ev.start.event, onDidTerminateDebugSession: ev.end.event, onDidChangeActiveDebugSession: ev.active.event, onDidReceiveDebugSessionCustomEvent: ev.custom.event, onDidChangeBreakpoints: ev.breakpoints.event, onDidChangeActiveStackItem: never,
    registerDebugConfigurationProvider: (type, provider) => { const entry = { type, provider }; configurationProviders.push(entry); return new Disposable(() => configurationProviders.splice(configurationProviders.indexOf(entry), 1)) },
    registerDebugAdapterDescriptorFactory: (type, factory) => { adapterFactories.set(type, factory); return new Disposable(() => adapterFactories.delete(type)) },
    registerDebugAdapterTrackerFactory: (type, factory) => { const entry = { type, factory }; trackerFactories.push(entry); return new Disposable(() => trackerFactories.splice(trackerFactories.indexOf(entry), 1)) },
    startDebugging: async (folder, nameOrConfiguration, options) => {
      const parent = options?.id ? options : options?.parentSession, noDebug = !!options?.noDebug
      const mine = typeof nameOrConfiguration === 'object' && (adapterFactories.has(nameOrConfiguration.type) || configurationProviders.some(p => p.type === nameOrConfiguration.type) || declaredAdapter(nameOrConfiguration.type))
      if (!mine) return !!await call('debug/start', { configuration: nameOrConfiguration, noDebug })
      return start(folder, nameOrConfiguration, { parent, noDebug })
    },
    stopDebugging: async session => { for (const s of session ? [sessions.get(session.id)] : [...sessions.values()]) await s?.stop() },
    addBreakpoints: list => tell('debug/setBreakpoints', { add: list.map(plain) }), removeBreakpoints: list => tell('debug/setBreakpoints', { remove: list.map(plain) }),
    asDebugSourceUri: (source, session) => source.sourceReference ? new Uri('debug', '', source.path ?? source.name, `session=${session?.id}&ref=${source.sourceReference}`) : Uri.file(source.path)
  }
  h.contentProviders.set('debug', { provideTextDocumentContent: async uri => { const [, id, ref] = /session=([\w-]+)&ref=(\d+)/.exec(uri.query) ?? []; return (await sessions.get(id)?.request('source', { sourceReference: Number(ref), source: { path: uri.path, sourceReference: Number(ref) } }))?.content ?? '' } })
}
