import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { BackendAPI } from '@/types'

/**
 * The interface's only door to the computer: every function here is a command of the Rust
 * backend (src-tauri/src/commands.rs). Components use it as `window.codegravity`.
 */

type TerminalEvent = { type: 'data'; data: string } | { type: 'exit'; exitCode: number }

const dataListeners = new Set<(payload: { id: string; data: string }) => void>()
const exitListeners = new Set<(payload: { id: string; exitCode: number }) => void>()

function subscribe<T>(listeners: Set<T>, listener: T) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

async function terminalCreate(opts: { cwd?: string; cols?: number; rows?: number }) {
  const onEvent = new Channel<TerminalEvent>()
  // The shell may print before the caller knows its id: hold that until it can be recognised.
  let id: string | null = null
  const early: TerminalEvent[] = []
  const deliver = (event: TerminalEvent) => {
    if (id === null) { early.push(event); return }
    if (event.type === 'data') for (const listener of dataListeners) listener({ id, data: event.data })
    else for (const listener of exitListeners) listener({ id, exitCode: event.exitCode })
  }
  onEvent.onmessage = deliver
  const created = await invoke<string>('terminal_create', { ...opts, onEvent })
  setTimeout(() => {
    id = created
    early.forEach(deliver)
  })
  return { success: true, id: created }
}

/** Alphabetical the way the user's language does it, folders first. */
const collator = new Intl.Collator(undefined, { sensitivity: 'base' })

async function fsReadDir(path: string) {
  const result = await invoke<Awaited<ReturnType<BackendAPI['fsReadDir']>>>('fs_read_dir', { path })
  result.entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || collator.compare(a.name, b.name))
  return result
}

/** For commands nobody waits for. */
function send(command: string, args?: Record<string, unknown>) {
  invoke(command, args).catch(err => console.error(command, err))
}

/** Keystrokes must reach the shell in the order they were typed, and simultaneous calls don't guarantee one. */
let lastWrite: Promise<unknown> = Promise.resolve()

/** Language servers count on it too: an edit that overtakes another leaves them with a different text. */
let lastMessage: Promise<unknown> = Promise.resolve()

const api: BackendAPI = {
  saveConfig: config => invoke('config_save', { config }),
  loadConfig: () => invoke('config_load'),
  clearConfig: () => invoke('config_clear'),
  selectFolder: () => invoke('select_folder'),
  exportApiKeys: payload => invoke('export_api_keys', { payload }),
  importApiKeys: () => invoke('import_api_keys'),

  fsReadDir,
  fsReadFile: path => invoke('fs_read_file', { path }),
  fsReadFileBinary: path => invoke('fs_read_file_binary', { path }),
  fsWriteFile: (path, content) => invoke('fs_write_file', { path, content }),
  fsCreateFile: path => invoke('fs_create_file', { path }),
  fsCreateDir: path => invoke('fs_create_dir', { path }),
  fsMove: (from, to) => invoke('fs_move', { from, to }),
  fsDelete: path => invoke('fs_delete', { path }),
  fsCopy: (from, to) => invoke('fs_copy', { from, to }),
  fsScanProject: rootPath => invoke('fs_scan_project', { rootPath }),

  terminalCreate,
  terminalWrite: (id, data) => {
    lastWrite = lastWrite.then(() => invoke('terminal_write', { id, data })).catch(err => console.error('terminal_write', err))
  },
  terminalResize: (id, cols, rows) => send('terminal_resize', { id, cols, rows }),
  terminalDispose: id => send('terminal_dispose', { id }),
  onTerminalData: listener => subscribe(dataListeners, listener),
  onTerminalExit: listener => subscribe(exitListeners, listener),

  searchInFiles: (query, rootPath, maxResults) => invoke('search_in_files', { query, rootPath, maxResults }),

  gitStatus: repoPath => invoke('git_status', { repoPath }),
  gitBranch: repoPath => invoke('git_branch', { repoPath }),
  gitListBranches: repoPath => invoke('git_list_branches', { repoPath }),
  gitCheckout: (repoPath, branch) => invoke('git_checkout', { repoPath, branch }),
  gitStage: (repoPath, file) => invoke('git_stage', { repoPath, file }),
  gitUnstage: (repoPath, file) => invoke('git_unstage', { repoPath, file }),
  gitCommit: (repoPath, message) => invoke('git_commit', { repoPath, message }),
  gitPush: repoPath => invoke('git_push', { repoPath }),
  gitPull: repoPath => invoke('git_pull', { repoPath }),
  gitDiscard: (repoPath, file) => invoke('git_discard', { repoPath, file }),
  gitShow: (repoPath, version, file) => invoke('git_show', { repoPath, version, file }),
  gitLog: (repoPath, skip, count) => invoke('git_log', { repoPath, skip, count }),
  gitCommitFiles: (repoPath, hash) => invoke('git_commit_files', { repoPath, hash }),
  gitDiffText: repoPath => invoke('git_diff_text', { repoPath }),

  aiChat: req => invoke('ai_chat', { req }),
  aiAbort: requestId => invoke('ai_abort', { requestId }),
  aiListModels: req => invoke('ai_list_models', { req }),
  aiOllamaLocalModels: modelsFolder => invoke('ai_ollama_local_models', { modelsFolder }),

  liveServerStart: (root, openPath) => invoke('live_server_start', { root, openPath }),
  liveServerStop: () => invoke('live_server_stop'),
  recordPreviewStart: (root, before, after) => invoke('record_preview_start', { root, before, after }),
  recordPreviewStop: () => invoke('record_preview_stop'),

  agentRun: (command, cwd, requestId) => invoke('agent_run', { command, cwd, requestId }),
  agentRunStop: requestId => invoke('agent_run_stop', { requestId }),

  lspInstalled: program => invoke('lsp_installed', { program }),
  lspStart: (id, program, args, cwd, listener) => {
    const onMessage = new Channel<string>()
    onMessage.onmessage = listener
    return invoke('lsp_start', { id, program, args, cwd, onMessage })
  },
  lspSend: (id, message) => {
    lastMessage = lastMessage.then(() => invoke('lsp_send', { id, message })).catch(err => console.error('lsp_send', err))
  },
  lspStop: id => send('lsp_stop', { id }),

  extSearch: (query, category) => invoke('ext_search', { query, category }),
  extInstall: id => invoke('ext_install', { id }),
  extInstallFile: path => invoke('ext_install_file', { path }),
  extPickFile: () => invoke('ext_pick_file'),
  extList: () => invoke('ext_list'),
  extRead: (id, path) => invoke('ext_read', { id, path }),
  extRemove: id => invoke('ext_remove', { id }),

  updateCheck: () => invoke('update_check'),
  updateInstall: listener => {
    const onProgress = new Channel<{ downloaded: number; total: number | null }>()
    onProgress.onmessage = p => listener(p.downloaded, p.total)
    return invoke('update_install', { onProgress })
  },

  windowReady: () => send('window_ready'),
  minimizeWindow: () => send('window_minimize'),
  maximizeWindow: () => send('window_maximize'),
  closeWindow: () => send('window_close'),
  setUnsaved: unsaved => send('window_set_unsaved', { unsaved }),
  onCloseRequested: listener => {
    const stop = listen('window:closeRequested', listener)
    return () => { void stop.then(off => off()) }
  }
}

window.codegravity = api
