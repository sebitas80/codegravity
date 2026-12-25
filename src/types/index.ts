export type LLMProvider = 'claude' | 'openai' | 'gemini' | 'deepseek' | 'qwen' | 'kimi' | 'nvidia' | 'groq' | 'openrouter' | 'mistral' | 'cohere' | 'xai' | 'huggingface' | 'perplexity' | 'ollama' | 'working' | 'codegravity'
export type Theme = 'dark' | 'light'
export type Language = 'en' | 'es' | 'fr' | 'de' | 'pt' | 'zh' | 'hi' | 'ar' | 'ru' | 'ja' | 'ko' | 'it' | 'tr' | 'id'

export interface AgentAsk {
  /** Reading files, listing folders and searching. */
  read: boolean
  write: boolean
  run: boolean
}

export interface AppConfig {
  username: string
  /** How the user wants the AI agent to address them in chat (distinct from `username`). */
  nickname?: string
  workspacePath: string
  provider: LLMProvider
  model: string
  /** True while the model was never picked by hand: it then follows the provider's newest release. */
  modelAuto?: boolean
  /** One key per provider, so switching providers never carries a key over. */
  apiKeys?: Partial<Record<LLMProvider, string>>
  /** Legacy single-key field from older configs; migrated into `apiKeys` on load. */
  apiKey?: string
  /** Per-provider "I have a paid plan" toggle (only meaningful for tiered providers, see TIERED_PROVIDERS). */
  paidTier?: Partial<Record<LLMProvider, boolean>>
  /** Last known health per provider+model, from the last time it was actually called. Absent = never tried. */
  modelStatus?: Partial<Record<LLMProvider, Record<string, 'ok' | 'error'>>>
  ollamaAutoConnect?: boolean
  theme: Theme
  language: Language
  /** "extension id|file" of the colour theme in use, when it isn't the app's own. */
  extensionTheme?: string
  iconTheme?: string
  /** Extensions with code that the user turned off. */
  disabledExtensions?: string[]
  autoUpdate?: boolean
  /** What the agent asks about before doing it. */
  agentAsk?: AgentAsk
  createdAt: number
  savedAt?: number
}

/** An extension as Open VSX lists it. */
export interface RegistryExtension {
  namespace: string
  name: string
  displayName?: string
  description?: string
  downloadCount?: number
  deprecated?: boolean
}

/** Portable file format for the API-keys export/import buttons in Settings — deliberately scoped to just the keys + their paid-tier flags, not the whole account (workspace, model choice, etc. are device-specific). */
export interface ApiKeysExportFile {
  type: 'codegravity-api-keys'
  version: 1
  exportedAt: number
  apiKeys: Partial<Record<LLMProvider, string>>
  paidTier: Partial<Record<LLMProvider, boolean>>
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AiChatRequest {
  provider: LLMProvider
  apiKey: string
  model: string
  system?: string
  messages: ChatMessage[]
  /** Lets the renderer cancel this specific in-flight call via `aiAbort`. */
  requestId?: string
}

export interface AiChatResult {
  success: boolean
  content: string
  /** The model hit its output limit, so `content` ends mid-way. */
  truncated?: boolean
  error?: string
}

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface SearchResult {
  file: string
  lineNumber: number
  line: string
  column: number
}

export interface GitCommit {
  hash: string
  author: string
  /** Seconds since 1970. */
  time: number
  subject: string
}

export interface GitCommitFile {
  path: string
  /** A(dded), M(odified) or D(eleted). */
  status: string
}

export interface GitFileStatus {
  /** Relative to the repository's top folder. */
  path: string
  absPath: string
  status: string
  staged: boolean
}

export interface IpcResult<T = unknown> {
  success: boolean
  data?: T
  error?: string
  path?: string
  config?: AppConfig | null
  content?: string
}

/** What the Rust backend offers the interface; implemented in src/services/backend.ts. */
export interface BackendAPI {
  // Config
  saveConfig:    (config: AppConfig) => Promise<IpcResult>
  loadConfig:    () => Promise<IpcResult<AppConfig>>
  clearConfig:   () => Promise<IpcResult>
  selectFolder:  () => Promise<{ success: boolean; path: string | null }>
  exportApiKeys: (payload: ApiKeysExportFile) => Promise<{ success: boolean; path: string | null; error?: string }>
  importApiKeys: () => Promise<{ success: boolean; data: unknown; error?: string }>

  // File system
  fsReadDir:        (path: string) => Promise<{ success: boolean; entries: FileEntry[]; error?: string }>
  fsReadFile:       (path: string) => Promise<{ success: boolean; content: string; isBinary?: boolean; error?: string }>
  fsReadFileBinary: (path: string) => Promise<{ success: boolean; base64: string; error?: string }>
  fsWriteFile:      (path: string, content: string) => Promise<{ success: boolean; error?: string }>
  fsCreateFile:     (path: string) => Promise<{ success: boolean; error?: string }>
  fsCreateDir:      (path: string) => Promise<{ success: boolean; error?: string }>
  fsMove:           (from: string, to: string) => Promise<{ success: boolean; error?: string }>
  fsDelete:         (path: string) => Promise<{ success: boolean; error?: string }>
  fsCopy:           (from: string, to: string) => Promise<{ success: boolean; error?: string }>
  fsScanProject:    (rootPath: string) => Promise<{ success: boolean; tree: string; keyFiles: { path: string; content: string }[]; error?: string }>

  // Terminal (real PTY session)
  terminalCreate:  (opts: { cwd?: string; cols?: number; rows?: number; program?: string; args?: string[]; env?: Record<string, string> }) => Promise<{ success: boolean; id: string; pid: number | null }>
  terminalWrite:   (id: string, data: string) => void
  terminalResize:  (id: string, cols: number, rows: number) => void
  terminalDispose: (id: string) => void
  onTerminalData:  (cb: (payload: { id: string; data: string }) => void) => () => void
  onTerminalExit:  (cb: (payload: { id: string; exitCode: number }) => void) => () => void

  // Search
  searchInFiles: (query: string, rootPath: string, maxResults?: number) => Promise<{ success: boolean; results: SearchResult[]; error?: string }>

  // Git
  gitStatus:       (repoPath: string) => Promise<{ success: boolean; files: GitFileStatus[]; error?: string }>
  gitBranch:       (repoPath: string) => Promise<{ success: boolean; branch: string }>
  gitListBranches: (repoPath: string) => Promise<{ success: boolean; branches: string[]; current: string; error?: string }>
  gitCheckout:     (repoPath: string, branch: string) => Promise<{ success: boolean; error?: string }>
  gitStage:        (repoPath: string, file?: string) => Promise<{ success: boolean; error?: string }>
  gitUnstage:      (repoPath: string, file?: string) => Promise<{ success: boolean; error?: string }>
  gitCommit:       (repoPath: string, message: string) => Promise<{ success: boolean; error?: string }>
  gitPush:         (repoPath: string) => Promise<{ success: boolean; error?: string }>
  gitPull:         (repoPath: string) => Promise<{ success: boolean; error?: string }>
  gitDiscard:      (repoPath: string, file: string) => Promise<{ success: boolean; error?: string }>
  /** A file (relative to the repository) in a commit, or 'index' for what's staged. Empty if it wasn't there. */
  gitShow:         (repoPath: string, version: string, file: string) => Promise<{ content: string; isBinary: boolean }>
  gitLog:          (repoPath: string, skip: number, count: number) => Promise<{ commits: GitCommit[] }>
  gitCommitFiles:  (repoPath: string, hash: string) => Promise<{ files: GitCommitFile[] }>
  /** What the next commit would contain, as text: the staged changes, or all of them if none is staged. */
  gitDiffText:     (repoPath: string) => Promise<{ success: boolean; diff: string; error?: string }>

  // AI
  aiChat: (req: AiChatRequest) => Promise<AiChatResult>
  aiAbort: (requestId: string) => Promise<{ success: boolean }>
  aiListModels: (req: { provider: LLMProvider; apiKey: string; paidTier: boolean }) => Promise<{ success: boolean; models: { id: string; label: string }[]; error?: string }>
  aiOllamaLocalModels: (modelsFolder: string) => Promise<{ success: boolean; models: string[]; error?: string }>

  // Live Server
  liveServerStart:  (root: string, openPath?: string) => Promise<{ success: boolean; port: number; url: string; error?: string }>
  liveServerStop:   () => Promise<{ success: boolean }>

  // Agent Record — before/after live preview server
  recordPreviewStart: (root: string, before: Record<string, string>, after: Record<string, string>) => Promise<{ success: boolean; port: number; error?: string }>
  recordPreviewStop: () => Promise<{ success: boolean }>

  // Commands run by the agent
  /** Resolves when the command ends, is stopped or runs out of time. */
  agentRun:     (command: string, cwd: string, requestId: string) => Promise<{ output: string; exitCode: number; ended: 'exit' | 'stopped' | 'timeout' | 'error' }>
  agentRunStop: (requestId: string) => Promise<{ success: boolean }>

  lspInstalled: (program: string) => Promise<boolean>
  /** Each message arrives as JSON text; an empty one means that the server ended. */
  lspStart:     (id: string, program: string, args: string[], cwd: string, onMessage: (message: string) => void) => Promise<{ success: boolean; processId?: number; error?: string }>
  lspSend:      (id: string, message: string) => void
  lspStop:      (id: string) => void

  extSearch:      (query: string, category: 'Themes' | 'Snippets' | '') => Promise<{ success: true; extensions: RegistryExtension[] } | { success: false; error: string }>
  extDetails:     (id: string) => Promise<ExtensionDetails>
  extDetailsFile: (path: string) => Promise<ExtensionDetails>
  /** `code`: the user agreed to let it run. Otherwise only its themes and snippets are kept. */
  extInstall:     (id: string, code: boolean, onProgress: (p: InstallProgress) => void) => Promise<{ success: boolean; error?: string }>
  extInstallFile: (path: string, code: boolean, onProgress: (p: InstallProgress) => void) => Promise<{ success: boolean; error?: string }>
  extPickFile:    () => Promise<{ path: string | null }>
  /** `manifest` is the extension's package.json and `texts` its package.nls.json. */
  extList:        (language: string) => Promise<{ extensions: { id: string; code: boolean; manifest: any; texts: any }[] }>
  extRead:        (id: string, path: string) => Promise<{ success: true; content: string } | { success: false; error: string }>
  extRemove:      (id: string) => Promise<{ success: boolean; error?: string }>
  extIcon:        (id: string, path: string) => Promise<string | null>
  /** Starts the process of these extensions; then lspSend and lspStop work with `key`. An empty message means that it ended. Answers the folders where each one has its own. */
  hostStart:      (key: string, ids: string[], cwd: string, onMessage: (message: string) => void) => Promise<{ success: true; extensions: string; data: string } | { success: false; needsNode?: boolean; error?: string }>
  hostSecret:     (value: string, open: boolean) => Promise<string | null>
  hostDialog:     (options: { kind: 'file' | 'files' | 'folder' | 'folders' | 'save'; title?: string; path?: string; filters?: Record<string, string[]> }) => Promise<string[]>
  nodeInstall:    (onProgress: (p: InstallProgress) => void) => Promise<{ success: boolean; error?: string }>

  // Updates
  /** `version` is null when this is already the latest one. */
  updateCheck:   () => Promise<{ success: boolean; version?: string | null; error?: string }>
  /** Installs the version found by the last check and reopens the app. Only returns if it fails. */
  updateInstall: (onProgress: (downloaded: number, total: number | null) => void) => Promise<{ success: boolean; error?: string }>

  // Window
  /** The first screen is painted: the window, hidden until now, can appear. */
  windowReady:    () => void
  minimizeWindow: () => void
  maximizeWindow: () => void
  closeWindow:    () => void
  /** While true, closing the window asks the interface first (see onCloseRequested). */
  setUnsaved:     (unsaved: boolean) => void
  onCloseRequested: (cb: () => void) => () => void
}

declare global {
  interface Window {
    codegravity: BackendAPI
  }
}

export interface InstallProgress { stage: 'download' | 'unpack'; done: number; total: number | null }

/** What the user sees before installing an extension. */
export type ExtensionDetails =
  | { success: true; id: string; code: boolean; data: boolean; needs: string[]; pack: string[]; name: string | null; version: string; publisher: string; verified: boolean | null; size: number | null }
  | { success: false; error: string }
