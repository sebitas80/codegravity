// The API of VS Code's own Git extension ("vscode.git"), which many others count on: here it's
// made with the computer's git program.
'use strict'
const { execFile } = require('child_process')
const fsp = require('fs/promises')
const path = require('path')

module.exports = h => {
  const { log, EventEmitter, Disposable, Uri, never, contentProviders, workspace, root, samePath } = h
  const STATUS = { INDEX_MODIFIED: 0, INDEX_ADDED: 1, INDEX_DELETED: 2, INDEX_RENAMED: 3, INDEX_COPIED: 4, MODIFIED: 5, DELETED: 6, UNTRACKED: 7, IGNORED: 8, INTENT_TO_ADD: 9, BOTH_MODIFIED: 18 }

  const git = (cwd, args, { input, binary } = {}) => new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, windowsHide: true, maxBuffer: 256 * 1024 * 1024, encoding: binary ? 'buffer' : 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C.UTF-8' } }, (err, stdout, stderr) => err ? reject(Object.assign(new Error(String(stderr) || err.message), { exitCode: err.code, stderr: String(stderr) })) : resolve(stdout))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
  const lines = text => text.split('\n').filter(Boolean)
  const FORMAT = '%H%n%P%n%an%n%ae%n%at%n%ct%n%B%x00'
  const parseLog = text => text.split('\0').map(t => t.replace(/^\n/, '')).filter(Boolean).map(entry => {
    const [hash, parents, authorName, authorEmail, authored, committed, ...message] = entry.split('\n')
    return { hash, parents: parents.split(' ').filter(Boolean), authorName, authorEmail, authorDate: new Date(authored * 1000), commitDate: new Date(committed * 1000), message: message.join('\n').trim() }
  })

  class Repository {
    constructor(folder) {
      this.rootUri = Uri.file(folder)
      this.inputBox = { value: '' }
      this.ui = { selected: true, onDidChange: never }
      this._changed = new EventEmitter()
      this.state = { HEAD: undefined, refs: [], remotes: [], submodules: [], worktrees: [], rebaseCommit: undefined, mergeChanges: [], indexChanges: [], workingTreeChanges: [], untrackedChanges: [], onDidChange: this._changed.event }
      this.onDidCommit = never; this.onDidCheckout = never
    }
    _git(...args) { return git(this.rootUri.fsPath, args) }
    async _then(...args) { const out = await this._git(...args); await this.status(); return out }
    _relative(p) { return path.relative(this.rootUri.fsPath, typeof p === 'string' ? p : p.fsPath).replace(/\\/g, '/') || '.' }
    async status() {
      const [text, remotes, refs] = await Promise.all([this._git('status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'), this._git('remote', '-v'), this.getRefs({}).catch(() => [])])
      const head = { type: 0, name: undefined, commit: undefined, upstream: undefined, ahead: 0, behind: 0 }, index = [], tree = [], untracked = [], merge = []
      const parts = text.split('\0')
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i], uri = name => Uri.file(path.join(this.rootUri.fsPath, name))
        if (p.startsWith('# branch.oid ')) head.commit = p.slice(13) === '(initial)' ? undefined : p.slice(13)
        else if (p.startsWith('# branch.head ')) head.name = p.slice(14) === '(detached)' ? undefined : p.slice(14)
        else if (p.startsWith('# branch.upstream ')) { const [remote, ...name] = p.slice(18).split('/'); head.upstream = { remote, name: name.join('/') } }
        else if (p.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(p); head.ahead = Number(m[1]); head.behind = Number(m[2]) }
        else if (/^[12] /.test(p)) {
          const fields = p.split(' '), renamed = p[0] === '2', name = fields.slice(renamed ? 9 : 8).join(' '), [x, y] = fields[1], from = renamed ? parts[++i] : name
          const change = status => ({ uri: uri(name), originalUri: uri(from), renameUri: renamed ? uri(name) : undefined, status })
          if (x !== '.') index.push(change({ M: 0, T: 0, A: 1, D: 2, R: 3, C: 4 }[x] ?? 0))
          if (y !== '.') tree.push(change({ M: 5, T: 5, D: 6, A: 9 }[y] ?? 5))
        } else if (p.startsWith('u ')) { const name = p.split(' ').slice(10).join(' '); merge.push({ uri: uri(name), originalUri: uri(name), renameUri: undefined, status: STATUS.BOTH_MODIFIED }) }
        else if (p.startsWith('? ')) untracked.push({ uri: uri(p.slice(2)), originalUri: uri(p.slice(2)), renameUri: undefined, status: STATUS.UNTRACKED })
      }
      const known = new Map()
      for (const line of lines(remotes)) { const [name, url, kind] = line.split(/\s+/), r = known.get(name) ?? { name, isReadOnly: false }; r[kind === '(push)' ? 'pushUrl' : 'fetchUrl'] = url; known.set(name, r) }
      const now = { HEAD: head, refs, remotes: [...known.values()], indexChanges: index, workingTreeChanges: [...tree, ...untracked], untrackedChanges: untracked, mergeChanges: merge }, print = JSON.stringify(now)
      if (print === this._print) return
      this._print = print
      Object.assign(this.state, now)
      this._changed.fire()
    }
    getConfigs() { return this._git('config', '--local', '-l', '-z').then(t => t.split('\0').filter(Boolean).map(l => { const at = l.indexOf('\n'); return { key: l.slice(0, at), value: l.slice(at + 1) } })) }
    getConfig(key) { return this._git('config', '--get', key).then(t => t.trim(), () => '') }
    getGlobalConfig(key) { return this._git('config', '--global', '--get', key).then(t => t.trim(), () => '') }
    setConfig(key, value) { return this._git('config', '--local', key, value) }
    unsetConfig(key) { return this._git('config', '--local', '--unset', key) }
    async getObjectDetails(ref, file) { const [mode, , object, size] = (await this._git('ls-tree', '-l', ref || 'HEAD', '--', this._relative(file))).split(/\s+/); return { mode, object, size: Number(size) } }
    async detectObjectType() { return { mimetype: 'text/plain' } }
    buffer(ref, file) { return git(this.rootUri.fsPath, ['show', `${ref}:${this._relative(file)}`], { binary: true }) }
    show(ref, file) { return this._git('show', `${ref}:${this._relative(file)}`) }
    async getCommit(ref) { return parseLog(await this._git('show', '-s', `--format=${FORMAT}`, ref))[0] }
    log(options = {}) {
      const args = ['log', `--format=${FORMAT}`, `-n${options.maxEntries ?? 32}`]
      if (options.skip) args.push(`--skip=${options.skip}`)
      if (options.author) args.push(`--author=${options.author}`)
      if (options.grep) args.push(`--grep=${options.grep}`)
      if (options.sortByAuthorDate) args.push('--author-date-order')
      if (options.reverse) args.push('--reverse', '--ancestry-path')
      if (options.range) args.push(options.range)
      else args.push(...options.refNames ?? [])
      return this._git(...args, '--', ...options.path ? [this._relative(options.path)] : []).then(parseLog, () => [])
    }
    add(paths) { return this._then('add', '-A', '--', ...paths.map(p => this._relative(p))) }
    revert(paths) { return this._then('reset', '-q', 'HEAD', '--', ...paths.map(p => this._relative(p))) }
    clean(paths) { return this._then('clean', '-f', '-q', '--', ...paths.map(p => this._relative(p))) }
    restore(paths, options = {}) { return this._then('restore', ...(options.staged ? ['--staged'] : []), ...(options.ref ? ['--source', options.ref] : []), '--', ...paths.map(p => this._relative(p))) }
    async apply(patch, reverse) { await this._then('apply', ...(reverse ? ['-R'] : []), typeof patch === 'string' && !patch.includes('\n') ? patch : '-') }
    diff(cached) { return this._git('diff', ...(cached ? ['--cached'] : [])) }
    diffWithHEAD(file) { return this.diffWith('HEAD', file) }
    diffWith(ref, file) { return file ? this._git('diff', ref, '--', this._relative(file)) : this._changes(ref) }
    diffIndexWithHEAD(file) { return this.diffIndexWith('HEAD', file) }
    diffIndexWith(ref, file) { return file ? this._git('diff', '--cached', ref, '--', this._relative(file)) : this._changes('--cached', ref) }
    diffBlobs(a, b) { return this._git('diff', a, b) }
    diffBetween(a, b, file) { return file ? this._git('diff', `${a}...${b}`, '--', this._relative(file)) : this._changes(`${a}...${b}`) }
    async _changes(...args) {
      const parts = (await this._git('diff', '--name-status', '-z', '--diff-filter=ADMR', ...args)).split('\0').filter(Boolean), found = [], uri = n => Uri.file(path.join(this.rootUri.fsPath, n))
      while (parts.length) { const kind = parts.shift(), from = parts.shift(), to = kind[0] === 'R' ? parts.shift() : from; found.push({ uri: uri(to), originalUri: uri(from), renameUri: kind[0] === 'R' ? uri(to) : undefined, status: { A: 1, D: 6, R: 3 }[kind[0]] ?? 5 }) }
      return found
    }
    hashObject(data) { return git(this.rootUri.fsPath, ['hash-object', '-w', '--stdin'], { input: data }).then(t => t.trim()) }
    createBranch(name, checkout, ref) { return this._then(...(checkout ? ['checkout', '-q', '-b'] : ['branch', '-q']), name, ...(ref ? [ref] : [])) }
    deleteBranch(name, force) { return this._then('branch', force ? '-D' : '-d', name) }
    async getBranch(name) { const found = (await this.getBranches({ remote: true })).find(b => b.name === name || (name === 'HEAD' && b.name === this.state.HEAD?.name)); if (!found) throw new Error(`No such branch: ${name}`); return found }
    getBranches(query = {}) { return this.getRefs(query).then(refs => refs.filter(r => r.type === 0 || (query.remote && r.type === 1))) }
    async getBranchBase() { return undefined }
    async getRefs(query = {}) {
      const text = await this._git('for-each-ref', '--format=%(refname)%09%(objectname)%09%(*objectname)%09%(upstream:short)', ...(query.sort === 'committerdate' ? ['--sort=-committerdate'] : []), ...[query.pattern ?? []].flat())
      return lines(text).map(line => {
        const [full, commit, peeled, upstream] = line.split('\t')
        if (full.startsWith('refs/heads/')) { const [remote, ...name] = upstream.split('/'); return { type: 0, name: full.slice(11), commit, upstream: upstream ? { remote, name: name.join('/') } : undefined } }
        if (full.startsWith('refs/remotes/')) return { type: 1, name: full.slice(13), commit, remote: full.slice(13).split('/')[0] }
        if (full.startsWith('refs/tags/')) return { type: 2, name: full.slice(10), commit: peeled || commit }
        return undefined
      }).filter(Boolean).slice(0, query.count ?? Infinity)
    }
    async getMergeBase(a, b) { return (await this._git('merge-base', a, b)).trim() }
    async checkIgnore(paths) { const out = await git(this.rootUri.fsPath, ['check-ignore', '--stdin', '-z'], { input: paths.join('\0') }).catch(() => ''); return new Set(out.split('\0').filter(Boolean)) }
    tag(name, message, ref) { return this._then('tag', ...(message ? ['-a', name, '-m', message] : [name]), ...(ref ? [ref] : [])) }
    deleteTag(name) { return this._then('tag', '-d', name) }
    checkout(ref) { return this._then('checkout', '-q', ref) }
    addRemote(name, url) { return this._then('remote', 'add', name, url) }
    removeRemote(name) { return this._then('remote', 'remove', name) }
    renameRemote(name, to) { return this._then('remote', 'rename', name, to) }
    fetch(options, ref, depth) { const o = typeof options === 'object' ? options : { remote: options, ref, depth }; return this._then('fetch', ...(o.prune ? ['--prune'] : []), ...(o.depth ? [`--depth=${o.depth}`] : []), ...(o.remote ? [o.remote] : []), ...(o.ref ? [o.ref] : [])) }
    pull(unshallow) { return this._then('pull', ...(unshallow ? ['--unshallow'] : [])) }
    push(remote, branch, upstream, force) { return this._then('push', ...(upstream ? ['-u'] : []), ...(force === 1 || force === 2 ? ['--force-with-lease'] : force === 0 ? ['--force'] : []), ...(remote ? [remote] : []), ...(branch ? [branch] : [])) }
    blame(file) { return this._git('blame', '--root', '--incremental', '--', this._relative(file)) }
    commit(message, o = {}) { return this._then('commit', '-m', message, ...(o.all ? ['-a'] : []), ...(o.amend ? ['--amend'] : []), ...(o.signoff ? ['--signoff'] : []), ...(o.empty ? ['--allow-empty'] : []), ...(o.noVerify ? ['--no-verify'] : [])) }
    merge(ref) { return this._then('merge', ref) }
    mergeAbort() { return this._then('merge', '--abort') }
    createStash(o = {}) { return this._then('stash', 'push', ...(o.message ? ['-m', o.message] : []), ...(o.includeUntracked ? ['-u'] : [])) }
    applyStash(n) { return this._then('stash', 'apply', ...(n === undefined ? [] : [`stash@{${n}}`])) }
    popStash(n) { return this._then('stash', 'pop', ...(n === undefined ? [] : [`stash@{${n}}`])) }
    dropStash(n) { return this._then('stash', 'drop', ...(n === undefined ? [] : [`stash@{${n}}`])) }
  }

  const opened = new EventEmitter(), stateChanged = new EventEmitter(), repositories = []
  async function openRepository(uri) {
    const top = (await git(uri.fsPath, ['rev-parse', '--show-toplevel']).catch(() => '')).trim()
    if (!top) return null
    const folder = path.normalize(top), old = repositories.find(r => samePath(r.rootUri.fsPath) === samePath(Uri.file(folder).fsPath))
    if (old) return old
    const repository = new Repository(folder)
    await repository.status().catch(err => log(err.message))
    repositories.push(repository)
    opened.fire(repository)
    return repository
  }
  const inside = (repository, uri) => { const rel = path.relative(samePath(repository.rootUri.fsPath), samePath(uri.fsPath)); return !rel.startsWith('..') && !path.isAbsolute(rel) }
  const api = {
    git: { path: 'git' }, state: 'uninitialized', repositories, onDidChangeState: stateChanged.event, onDidPublish: never, onDidOpenRepository: opened.event, onDidCloseRepository: never,
    toGitUri: (uri, ref) => uri.with({ scheme: 'git', path: uri.path, query: JSON.stringify({ path: uri.fsPath, ref }) }),
    getRepository: uri => repositories.filter(r => inside(r, uri)).sort((a, b) => b.rootUri.path.length - a.rootUri.path.length)[0] ?? null,
    getRepositoryRoot: async uri => { const top = (await git((await fsp.stat(uri.fsPath)).isDirectory() ? uri.fsPath : path.dirname(uri.fsPath), ['rev-parse', '--show-toplevel']).catch(() => '')).trim(); return top ? Uri.file(path.normalize(top)) : null },
    init: async uri => { await git(uri.fsPath, ['init']); return openRepository(uri) }, openRepository,
    clone: async (uri, options = {}) => { const parent = options.parentPath ?? root(); await git(parent, ['clone', uri.toString(true)]); return Uri.file(path.join(parent, path.basename(uri.path).replace(/\.git$/, ''))) }
  }
  for (const name of ['registerRemoteSourceProvider', 'registerRemoteSourcePublisher', 'registerCredentialsProvider', 'registerPostCommitCommandsProvider', 'registerPushErrorHandler', 'registerBranchProtectionProvider', 'registerSourceControlHistoryItemDetailsProvider']) api[name] = () => new Disposable()

  let starting
  /** Only when an extension asks: most never do. */
  const start = () => starting ??= (async () => {
    // This path is what some use to call git by themselves.
    const where = await new Promise(done => execFile(process.platform === 'win32' ? 'where' : 'which', ['git'], { windowsHide: true }, (err, out) => done(err ? '' : out.split(/\r?\n/)[0].trim())))
    if (where) api.git.path = where
    const folder = workspace.workspaceFolders?.[0]?.uri
    if (folder) await openRepository(folder)
    api.state = 'initialized'
    stateChanged.fire('initialized')
    // The files say when to look again, but not more than once a second.
    let timer
    const soon = () => { timer ??= setTimeout(() => { timer = undefined; repositories.forEach(r => r.status().catch(() => {})) }, 1000) }
    if (!folder) return
    try { require('fs').watch(folder.fsPath, { recursive: true }, (_k, name) => { if (!/node_modules|index\.lock|\.git[\\/](objects|logs)/.test(String(name))) soon() }).on('error', () => {}) } catch { /* it isn't kept up to date */ }
  })().catch(err => log(err?.stack ?? err))

  contentProviders.set('git', { provideTextDocumentContent: async uri => {
    let query = {}
    try { query = JSON.parse(uri.query) } catch { /* only a path */ }
    const file = query.path ?? uri.fsPath, repository = await openRepository(Uri.file(path.dirname(file)))
    return repository ? repository.show(query.ref === '~' || query.ref === undefined ? '' : query.ref, file).catch(() => '') : ''
  } })

  const exported = { enabled: true, onDidChangeEnablement: never, model: undefined, getAPI: () => { void start(); return api } }
  h.gitExtension = { id: 'vscode.git', isActive: true, extensionKind: 1, extensionPath: '', extensionUri: Uri.file('/'), packageJSON: { id: 'vscode.git', name: 'git', publisher: 'vscode', displayName: 'Git', version: '1.0.0', isBuiltin: true }, get exports() { return exported }, activate: async () => { await start(); return exported } }
}
