// The rest of the window that extensions can use: tasks, other source controls, tests, editors of
// their own and signing in.
'use strict'
const path = require('path')
const fsp = require('fs/promises')

module.exports = h => {
  const { tell, call, handlers, log, commands, realPath, classes, Disposable, EventEmitter, Uri, never, noToken, workspace, window, root, createTerminal, createWebview, webviews } = h
  let next = 0
  const later = (work, ms = 60) => { let timer; return () => { clearTimeout(timer); timer = setTimeout(work, ms) } }

  // ───────────────────────────── Tasks ─────────────────────────────

  const taskEvents = Object.fromEntries(['start', 'end', 'startProcess', 'endProcess'].map(n => [n, new EventEmitter()]))
  const taskProviders = [], executions = []
  const quoted = part => typeof part === 'string' ? /[\s"&|<>^();]/.test(part) ? `"${part.replace(/"/g, process.platform === 'win32' ? '""' : '\\"')}"` : part : quoted(part.value)

  async function executeTask(task) {
    const execution = task.execution
    if (!execution) throw new Error(`The task "${task.name}" has nothing to run`)
    const o = execution.options ?? {}, cwd = o.cwd ?? root(), env = { ...o.env }
    let options
    if (execution.callback) options = { name: task.name, pty: await execution.callback(task.definition) }
    else if (execution.process) options = { name: task.name, cwd, env, shellPath: execution.process, shellArgs: execution.args }
    else {
      const line = execution.commandLine ?? [execution.command, ...execution.args ?? []].map(quoted).join(' ')
      // The line goes in a variable: on its way through the arguments its quotes would change.
      options = o.executable ? { name: task.name, cwd, env, shellPath: o.executable, shellArgs: [...o.shellArgs ?? [], line] }
        : process.platform === 'win32' ? { name: task.name, cwd, env: { ...env, CODEGRAVITY_TASK: line }, shellPath: process.env.COMSPEC ?? 'cmd.exe', shellArgs: ['/d', '/c', '%CODEGRAVITY_TASK%'] }
        : { name: task.name, cwd, env, shellPath: '/bin/sh', shellArgs: ['-c', line] }
    }
    const terminal = createTerminal({ ...options, keep: true }), run = { task, terminate: () => terminal.dispose() }
    if (task.presentationOptions?.reveal !== 3) terminal.show(true)
    executions.push(run)
    run.done = new Promise(resolve => {
      terminal.onExit = exitCode => {
        if (!executions.includes(run)) return
        executions.splice(executions.indexOf(run), 1)
        taskEvents.endProcess.fire({ execution: run, exitCode }); taskEvents.end.fire({ execution: run })
        resolve(exitCode)
      }
    })
    taskEvents.start.fire({ execution: run })
    void terminal.processId.then(processId => taskEvents.startProcess.fire({ execution: run, processId }))
    return run
  }

  /** The ones written in the project's tasks.json. */
  async function writtenTasks() {
    const folder = workspace.workspaceFolders?.[0]
    if (!folder) return []
    let json
    try { json = parseJsonc(await fsp.readFile(path.join(folder.uri.fsPath, '.vscode', 'tasks.json'), 'utf8')) } catch { return [] }
    const system = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform], found = []
    for (const raw of json.tasks ?? []) {
      const t = await h.replaceVariables({ ...raw, ...raw[system] }, folder, json.inputs).catch(() => null)
      if (!t) continue
      const options = { ...json.options, ...t.options }, name = t.label ?? t.taskName ?? t.script ?? t.command ?? ''
      const execution = !t.command ? undefined : t.type === 'process' ? new classes.ProcessExecution(t.command, t.args ?? [], options) : t.args?.length ? new classes.ShellExecution(t.command, t.args, options) : new classes.ShellExecution(t.command, options)
      const task = Object.assign(new classes.Task({ ...t, type: t.type ?? 'shell' }, folder, String(name), 'Workspace', execution), { isBackground: !!t.isBackground, dependsOn: [t.dependsOn ?? []].flat(), group: typeof t.group === 'object' ? { id: t.group.kind, isDefault: t.group.isDefault } : t.group ? { id: t.group } : undefined })
      if (!execution && t.type === 'npm') task.execution = new classes.ShellExecution(`npm run ${t.script}`, options)
      if (!task.execution) { const provider = taskProviders.find(p => p.type === t.type); task.execution = (await provider?.provider.resolveTask?.(task, noToken()))?.execution }
      if (task.execution || task.dependsOn.length) found.push(task)
    }
    return found
  }
  const parseJsonc = text => JSON.parse(text.replace(/^﻿/, '').replace(/("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? '').replace(/("(?:[^"\\\n]|\\.)*")|,(?=\s*[}\]])/g, (_, s) => s ?? ''))
  const fetchTasks = async (filter, written = true) => {
    const offered = await Promise.all(taskProviders.filter(p => !filter?.type || p.type === filter.type).map(async p => { try { return await p.provider.provideTasks(noToken()) ?? [] } catch (err) { log(err?.stack ?? err); return [] } }))
    return [...(written ? (await writtenTasks()).filter(t => !filter?.type || t.definition.type === filter.type) : []), ...offered.flat()]
  }
  async function runWithOthers(task, all) {
    for (const name of task.dependsOn ?? []) { const code = await runNamed(name, all); if (code) return code }
    if (!task.execution) return 0
    const run = await executeTask(task)
    // One that never ends, such as a watcher: it's enough that it has started.
    return task.isBackground ? 0 : run.done
  }
  async function runNamed(name, all) {
    all ??= await fetchTasks()
    const label = typeof name === 'string' ? name : name?.label ?? name?.task ?? name?.script
    const task = all.find(t => t.name === label || `${t.source}: ${t.name}` === label || `${t.definition.type}: ${t.name}` === label || (typeof name === 'object' && Object.entries(name).every(([k, v]) => t.definition[k] === v)))
    if (!task) throw new Error(`Task not found: ${label}`)
    return runWithOthers(task, all)
  }
  h.runTaskByName = name => runNamed(name)
  let listed = []
  handlers['tasks/list'] = async ({ written }) => { listed = await fetchTasks(undefined, written); return listed.map(t => ({ name: t.name, source: t.source, detail: t.detail })) }
  handlers['tasks/run'] = ({ index }) => void runWithOthers(listed[index], listed).catch(err => window.showErrorMessage(err.message))
  h.tasks = {
    get taskExecutions() { return [...executions] }, fetchTasks, executeTask,
    registerTaskProvider: (type, provider) => { const entry = { type, provider }; taskProviders.push(entry); return new Disposable(() => taskProviders.splice(taskProviders.indexOf(entry), 1)) },
    onDidStartTask: taskEvents.start.event, onDidEndTask: taskEvents.end.event, onDidStartTaskProcess: taskEvents.startProcess.event, onDidEndTaskProcess: taskEvents.endProcess.event
  }

  // ───────────────────────────── Source controls ─────────────────────────────

  const controls = new Map()
  h.scm = {
    inputBox: { value: '' },
    createSourceControl: (id, label, rootUri) => {
      const key = `scm${++next}`, groups = [], fields = { count: undefined, commitTemplate: undefined, acceptInputCommand: undefined, statusBarCommands: undefined, quickDiffProvider: undefined }
      const input = { value: '', placeholder: '', enabled: true, visible: true }
      const update = later(() => controls.has(key) && tell('scm/update', {
        key, id, label, input: input.visible ? { value: input.value, placeholder: input.placeholder } : null, accept: !!fields.acceptInputCommand, count: fields.count ?? groups.reduce((n, g) => n + g.resourceStates.length, 0),
        groups: groups.filter(g => g.resourceStates.length || !g.hideWhenEmpty).map(g => ({ id: g.id, label: g.label, context: g.contextValue, resources: g.resourceStates.slice(0, 2000).map(r => ({ name: path.basename(r.resourceUri.path), folder: path.dirname(workspace.asRelativePath(r.resourceUri)).replace(/^\.$/, ''), context: r.contextValue, faded: r.decorations?.faded, struck: r.decorations?.strikeThrough, tooltip: r.decorations?.tooltip })) }))
      }))
      const watched = target => new Proxy(target, { set: (t, k, v) => { t[k] = v; update(); return true } })
      const control = {
        id, label, rootUri, inputBox: watched(input),
        createResourceGroup: (groupId, groupLabel) => {
          const group = watched({ id: groupId, label: groupLabel, resourceStates: [], hideWhenEmpty: false, contextValue: undefined, dispose: () => { groups.splice(groups.findIndex(g => g.id === groupId), 1); update() } })
          groups.push(group); update()
          return group
        },
        dispose: () => { controls.delete(key); tell('scm/update', { key }) }
      }
      controls.set(key, { control, groups, fields, input })
      update()
      return new Proxy(control, { get: (t, k) => k in t ? t[k] : fields[k], set: (_t, k, v) => { fields[k] = v; update(); return true } })
    }
  }
  const resourceAt = ({ key, group, index }) => controls.get(key)?.groups.find(g => g.id === group)?.resourceStates[index]
  const tryCommand = (c, ...args) => c && void commands.executeCommand(c.command ?? c, ...(c.arguments ?? args)).catch(err => { log(err?.stack ?? err); void window.showErrorMessage(String(err?.message ?? err)) })
  handlers['scm/input'] = ({ key, value }) => { const c = controls.get(key); if (c) c.input.value = value }
  handlers['scm/accept'] = ({ key }) => tryCommand(controls.get(key)?.fields.acceptInputCommand)
  handlers['scm/open'] = at => { const r = resourceAt(at); if (r) r.command ? tryCommand(r.command) : void h.builtIn['vscode.open'](r.resourceUri) }
  handlers['scm/command'] = ({ command, key, group, index }) => { const c = controls.get(key); if (c) tryCommand({ command, arguments: index !== undefined ? [resourceAt({ key, group, index })] : group ? [c.groups.find(g => g.id === group)] : [c.control] }) }

  // ───────────────────────────── Tests ─────────────────────────────

  const testControllers = new Map()
  h.tests = {
    createTestController: (id, label) => {
      const key = `t${++next}`, profiles = new Map(), states = new Map(), nodes = new Map()
      const update = later(() => testControllers.has(key) && tell('tests/update', { key, label, profiles: [...profiles].map(([k, p]) => ({ key: k, label: p.label, kind: p.kind, isDefault: p.isDefault })), refresh: !!controller.refreshHandler, items: plain(controller.items) }), 100)
      const plain = items => [...items].map(([, i]) => { nodes.set(i._key, i); const s = states.get(i._key); return { key: i._key, id: i.id, label: i.label, description: i.description, busy: i.busy, state: s?.state, message: s?.message, duration: s?.duration, path: i.uri?.scheme === 'file' ? realPath(i.uri) : undefined, line: i.range?.start.line, more: i.canResolveChildren, children: plain(i.children) } })
      const collection = parent => {
        const map = new Map()
        const changed = () => update()
        return {
          get size() { return map.size }, get: i => map.get(i), add: item => { item._parent = parent; item._key = `${parent?._key ?? ''}/${item.id}`; map.set(item.id, item); changed() }, delete: i => { map.delete(i); changed() },
          replace: items => { map.clear(); for (const i of items) { i._parent = parent; i._key = `${parent?._key ?? ''}/${i.id}`; map.set(i.id, i) } changed() }, forEach: (f, thisArg) => map.forEach(i => f.call(thisArg, i)), [Symbol.iterator]: () => map[Symbol.iterator]()
        }
      }
      const controller = {
        id, label, items: collection(undefined), resolveHandler: undefined, refreshHandler: undefined, relatedCodeProvider: undefined,
        createTestItem: (itemId, itemLabel, uri) => { const item = { id: itemId, label: itemLabel, uri, tags: [], canResolveChildren: false, busy: false, get parent() { return this._parent } }; item._key = `/${itemId}`; const made = new Proxy(item, { set: (t, k, v) => { t[k] = v; if (!String(k).startsWith('_')) update(); return true } }); item.children = collection(made); return made },
        createRunProfile: (name, kind, runHandler, isDefault = false, tag) => { const k = `p${++next}`, profile = { label: name, kind, runHandler, isDefault, tag, supportsContinuousRun: false, configureHandler: undefined, onDidChangeDefault: never, dispose: () => { profiles.delete(k); update() } }; profiles.set(k, profile); update(); return profile },
        createTestRun: (request, name) => {
          const source = new h.CancellationTokenSource(), disposed = new EventEmitter()
          let channel
          const mark = state => (item, ...rest) => { const messages = Array.isArray(rest[0]) || rest[0]?.message !== undefined ? [rest.shift()].flat() : []; states.set(item._key, { state, message: messages.map(m => m.message?.value ?? m.message).join('\n') || undefined, duration: rest[0] }); update() }
          const print = text => { channel ??= window.createOutputChannel(`${label} tests`); channel.append(text.replace(/\r\n/g, '\n').replace(/\x1b\[[\d;]*m/g, '')) }
          running.add(source)
          return { name, token: source.token, isPersisted: true, enqueued: mark('queued'), started: mark('running'), skipped: mark('skipped'), failed: mark('failed'), errored: mark('failed'), passed: (item, duration) => { states.set(item._key, { state: 'passed', duration }); update() }, appendOutput: print, addCoverage() {}, onDidDispose: disposed.event, end: () => { running.delete(source); for (const [k, s] of states) if (/queued|running/.test(s.state)) states.delete(k); update() } }
        },
        invalidateTestResults: () => {}, dispose: () => { testControllers.delete(key); tell('tests/update', { key }) }
      }
      const running = new Set()
      testControllers.set(key, { controller, profiles, nodes, running, update })
      update()
      // The list is found out right away and not when a panel opens: there's nothing to show until then.
      setTimeout(() => void Promise.resolve(controller.resolveHandler?.(undefined)).catch(err => log(err?.stack ?? err)), 500)
      return controller
    }
  }
  handlers['tests/run'] = async ({ key, profile, item }) => {
    const c = testControllers.get(key), p = c?.profiles.get(profile), only = item && c.nodes.get(item)
    if (!p) return
    const source = new h.CancellationTokenSource()
    c.running.add(source)
    try { await p.runHandler(new classes.TestRunRequest(only ? [only] : undefined, undefined, p), source.token) } catch (err) { log(err?.stack ?? err); void window.showErrorMessage(String(err?.message ?? err)) } finally { c.running.delete(source) }
  }
  handlers['tests/stop'] = ({ key }) => testControllers.get(key)?.running.forEach(s => s.cancel())
  handlers['tests/refresh'] = ({ key }) => testControllers.get(key)?.controller.refreshHandler?.(noToken())
  handlers['tests/more'] = ({ key, item }) => { const c = testControllers.get(key), node = c?.nodes.get(item); return node && c.controller.resolveHandler?.(node) }

  // ───────────────────────────── Editors of their own ─────────────────────────────

  const customEditors = new Map(), openCustom = new Map()
  window.registerCustomEditorProvider = (viewType, provider, options) => {
    const entry = { provider, options }
    customEditors.set(viewType, entry)
    provider.onDidChangeCustomDocument?.(e => { const open = [...openCustom.values()].find(o => o.document === e.document); if (!open) return; if (e.undo) { open.done.push(e); open.undone.length = 0 } tell('custom/dirty', { handle: open.handle, dirty: true }) })
    return new Disposable(() => customEditors.delete(viewType))
  }
  handlers['custom/open'] = async ({ viewType, path: file, title }) => {
    const entry = customEditors.get(viewType)
    if (!entry) throw new Error(`No editor "${viewType}"`)
    const uri = Uri.file(file), view = createWebview(entry.options?.webviewOptions ?? {}), state = new EventEmitter(), disposed = new EventEmitter()
    const panel = {
      viewType, webview: view.api, options: {}, active: true, visible: true, viewColumn: 1, iconPath: undefined, title, onDidChangeViewState: state.event, onDidDispose: disposed.event,
      reveal: () => tell('panel/show', { handle: view.handle }), dispose: () => tell('panel/close', { handle: view.handle })
    }
    const open = { handle: view.handle, entry, done: [], undone: [], uri }
    openCustom.set(view.handle, open)
    h.panels.set(view.handle, { panel, changedState: state, closed: () => { h.panels.delete(view.handle); webviews.delete(view.handle); openCustom.delete(view.handle); disposed.fire(); open.document?.dispose?.() } })
    void (async () => {
      if (entry.provider.resolveCustomTextEditor) await entry.provider.resolveCustomTextEditor(await h.openDocument(uri), panel, noToken())
      else { open.document = await entry.provider.openCustomDocument(uri, { backupId: undefined, untitledDocumentData: undefined }, noToken()); await entry.provider.resolveCustomEditor(open.document, panel, noToken()) }
    })().catch(err => { log(err?.stack ?? err); void window.showErrorMessage(String(err?.message ?? err)) })
    return { handle: view.handle }
  }
  handlers['custom/save'] = async ({ handle }) => {
    const open = openCustom.get(handle)
    if (open?.document) await open.entry.provider.saveCustomDocument(open.document, noToken())
    else if (open) await (await h.openDocument(open.uri)).save()
    tell('custom/dirty', { handle, dirty: false })
    return true
  }
  handlers['custom/undo'] = async ({ handle, redo }) => { const open = openCustom.get(handle), from = redo ? open?.undone : open?.done, edit = from?.pop(); if (!edit) return; await (redo ? edit.redo : edit.undo)(); (redo ? open.done : open.undone).push(edit) }

  // ───────────────────────────── Signing in ─────────────────────────────

  const authenticators = new Map(), sessionsChanged = new EventEmitter()
  /** GitHub's own way in belongs to VS Code; here the user gives a token of theirs, once, and only if they want. */
  const github = {
    label: 'GitHub',
    getSessions: async scopes => { const ext = h.primary, closed = ext.saved.secrets?.['~github']; if (!closed) return []; const token = await call('secret/open', { value: closed }); return token ? [{ id: 'github', accessToken: token, account: ext.saved.github ?? { id: 'github', label: 'GitHub' }, scopes: scopes ?? [] }] : [] },
    createSession: async scopes => {
      const token = await window.showInputBox({ title: `${h.primary.name}: GitHub`, prompt: `github.com/settings/tokens${scopes?.length ? ` (${scopes.join(', ')})` : ''}`, placeHolder: 'ghp_…', password: true })
      if (!token) throw new Error('User did not consent to login.')
      const user = await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${token}`, 'user-agent': 'CodeGravity' } }).then(r => r.ok ? r.json() : null)
      if (!user) throw new Error('GitHub: 401')
      const ext = h.primary;
      (ext.saved.secrets ??= {})['~github'] = await call('secret/close', { value: token }); ext.saved.github = { id: String(user.id), label: user.login }
      await ext.save()
      return (await github.getSessions(scopes))[0]
    },
    removeSession: async () => { delete h.primary.saved.secrets?.['~github']; await h.primary.save() }
  }
  const authenticator = id => authenticators.get(id)?.provider ?? (id === 'github' ? github : undefined)
  h.authentication = {
    onDidChangeSessions: sessionsChanged.event,
    registerAuthenticationProvider: (id, label, provider) => { authenticators.set(id, { label, provider }); const off = provider.onDidChangeSessions?.(() => sessionsChanged.fire({ provider: { id, label } })); return new Disposable(() => { off?.dispose?.(); authenticators.delete(id) }) },
    getAccounts: async id => (await authenticator(id)?.getSessions(undefined, {}) ?? []).map(s => s.account),
    getSession: async (id, scopes, options = {}) => {
      const provider = authenticator(id), wanted = Array.isArray(scopes) ? scopes : []
      if (!provider) { if (options.createIfNone || options.forceNewSession) throw new Error(`No way to sign in to "${id}"`); return undefined }
      const found = options.forceNewSession ? [] : await provider.getSessions(wanted, { account: options.account })
      if (found?.length) return found[0]
      if (!options.createIfNone && !options.forceNewSession) return undefined
      const session = await provider.createSession(wanted, { account: options.account })
      sessionsChanged.fire({ provider: { id, label: authenticators.get(id)?.label ?? id } })
      return session
    }
  }
}
