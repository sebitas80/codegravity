export type LLMProvider = 'claude' | 'openai' | 'gemini' | 'deepseek' | 'qwen' | 'kimi' | 'nvidia' | 'groq' | 'openrouter' | 'mistral' | 'cohere' | 'xai' | 'huggingface' | 'perplexity' | 'ollama' | 'working' | 'codegravity'
export type Theme = 'dark' | 'light'
export type Language = 'en' | 'es' | 'fr' | 'de' | 'pt' | 'zh' | 'hi' | 'ar' | 'ru' | 'ja' | 'ko' | 'it' | 'tr' | 'id'

export interface AgentAsk {
  /** Reading files, listing folders and searching. */
  read: boolean
  write: boolean
  run: boolean
  /** Using the tools of MCP servers. */
  mcp: boolean
}

/** A program or address that offers tools to the agent, in the shape other apps use for it. */
export interface McpServerConfig {
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  disabled?: boolean
}

/** What was used of a model, and what it cost in dollars. */
export interface Spending {
  tokens: number
  cost: number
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
  mcpServers?: Record<string, McpServerConfig>
  /** By month ("2026-12"). */
  spending?: Record<string, Spending>
  /** Dollars per month after which the agent stops; 0 or absent for no limit. */
  spendingLimit?: number
  /** "provider::model" of the ones that can't use tools the native way. */
  textOnlyModels?: string[]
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

export interface ChatImage {
  mime: string
  /** In base64. */
  data: string
}

export interface ToolCall {
  id: string
  name: string
  input: Record<string, unknown>
  /** What the model wrote, when it wasn't valid JSON. */
  invalid?: string
}

export interface ToolResult {
  id: string
  content: string
  failed?: boolean
  images?: ChatImage[]
}

export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema of its input. */
  parameters: Record<string, unknown>
}

/** One shape for every provider; ai.rs turns it into theirs. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  images?: ChatImage[]
  calls?: ToolCall[]
  results?: ToolResult[]
  /** The provider's own form of this answer, only for the same model that gave it. */
  raw?: unknown
}

export interface TokenUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** In dollars, when the provider says it. */
  cost?: number
}

/** What arrives while the model answers. `input` is what it's writing for the tool of the last `call`. */
export type ChatEvent =
  | { type: 'text' | 'note' | 'input'; text: string }
  | { type: 'thinking' }
  | { type: 'call'; name: string }

/** Prices in dollars per million tokens. Null where the catalog doesn't know. */
export interface ModelInfo {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  tools: boolean | null
  images: boolean | null
}

export interface CodePlace {
  /** Relative to the folder searched. */
  path: string
  start: number
  end: number
  name: string
  score: number
  text: string | null
}

export interface AiChatRequest {
  provider: LLMProvider
  apiKey: string
  model: string
  system?: string
  messages: ChatMessage[]
  tools?: ToolSpec[]
  /** Lets the renderer cancel this specific in-flight call via `aiAbort`. */
  requestId?: string
}

export interface AiChatResult {
  success: boolean
  content: string
  /** The model hit its output limit, so `content` ends mid-way. */
  truncated?: boolean
  /** What it said it was doing between tools, when that comes apart from the text. */
  notes?: string[]
  calls?: ToolCall[]
  raw?: unknown
  usage?: TokenUsage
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

  /** Finds code by what it's about. `text`: bring the start of each place. */
  codeFind: (rootPath: string, query: string, max: number, text: boolean) => Promise<{ places: CodePlace[]; files: number }>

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
  aiChat: (req: AiChatRequest, onEvent?: (event: ChatEvent) => void) => Promise<AiChatResult>
  aiModelInfo: (provider: LLMProvider, model: string) => Promise<ModelInfo | null>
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
  /** Resolves when the command ends, is stopped or runs out of time. `onOutput` gets the last part of what it has printed so far. */
  agentRun:     (command: string, cwd: string, requestId: string, onOutput?: (text: string) => void) => Promise<{ output: string; exitCode: number; ended: 'exit' | 'stopped' | 'timeout' | 'error' }>
  agentRunStop: (requestId: string) => Promise<{ success: boolean }>

  lspInstalled: (program: string) => Promise<boolean>
  /** Each message arrives as JSON text; an empty one means that the server ended. */
  lspStart:     (id: string, program: string, args: string[], cwd: string, onMessage: (message: string) => void) => Promise<{ success: boolean; processId?: number; error?: string }>
  lspSend:      (id: string, message: string) => void
  lspStop:      (id: string) => void

  /** Starts an MCP server; lspSend and lspStop work with its `id`. When it ends, `{"complaint": "…"}` and an empty message arrive. */
  mcpStart: (id: string, command: string, args: string[], env: Record<string, string>, onMessage: (message: string) => void) => Promise<{ success: boolean; error?: string }>
  mcpHttp:  (url: string, headers: Record<string, string>, message: unknown) => Promise<{ status?: number; session?: string; answer?: any; error?: string }>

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
  isWindowMaximized: () => Promise<boolean>
  dragWindow:     () => void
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
