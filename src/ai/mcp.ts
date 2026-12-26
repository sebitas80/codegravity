import { create } from 'zustand'
import { useSettingsStore } from '@/stores/settingsStore'
import { saveConfig } from '@/services/ipc-client'
import type { ChatImage, McpServerConfig, ToolSpec } from '@/types'

/** The client side of the Model Context Protocol: only its tools, over standard input/output or HTTP. */

const PROTOCOL = '2025-06-18'
/** npx may have to download the server the first time. */
const START_MS = 90_000
const CALL_MS = 300_000
/** How long a task waits for the servers that are still starting. */
const TURN_WAIT_MS = 30_000
const MAX_TEXT = 60_000
const MAX_NAME = 64

interface McpTool { name: string; description?: string; inputSchema?: Record<string, unknown> }

export interface McpServerState {
  status: 'starting' | 'ready' | 'error'
  error?: string
  tools: McpTool[]
}

export const useMcpStore = create<{ servers: Record<string, McpServerState> }>(() => ({ servers: {} }))

function report(name: string, change: Partial<McpServerState>) {
  useMcpStore.setState(s => ({ servers: { ...s.servers, [name]: { ...(s.servers[name] ?? { status: 'starting', tools: [] }), ...change } } }))
}

type Send = (method: string, params: unknown) => Promise<any>
interface Connection { request: Send; notify: (method: string) => void; stop: () => void }

function withLimit<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('t:agent.timeout')), ms) })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

async function connectProgram(config: McpServerConfig, onEnd: (reason: string) => void, onToolsChanged: () => void): Promise<Connection> {
  const id = crypto.randomUUID()
  const waiting = new Map<number, { resolve: (result: any) => void; reject: (err: Error) => void }>()
  let seq = 0
  let complaint = ''
  let closed = false
  const send = (message: object) => window.codegravity.lspSend(id, JSON.stringify({ jsonrpc: '2.0', ...message }))
  const close = (reason: string) => {
    if (closed) return
    closed = true
    for (const { reject } of waiting.values()) reject(new Error(reason))
    waiting.clear()
  }

  const res = await window.codegravity.mcpStart(id, config.command!, config.args ?? [], config.env ?? {}, raw => {
    if (closed) return
    if (!raw) {
      const reason = complaint || 't:mcp.ended'
      close(reason)
      onEnd(reason)
      return
    }
    let message: any
    try { message = JSON.parse(raw) } catch { return }
    if (message.complaint !== undefined) { complaint = message.complaint; return }
    if (message.method) {
      if (message.method === 'notifications/tools/list_changed') onToolsChanged()
      if (message.id === undefined) return
      send(message.method === 'ping' ? { id: message.id, result: {} } : { id: message.id, error: { code: -32601, message: 'Not supported' } })
      return
    }
    const asked = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) asked?.reject(new Error(message.error.message ?? 'Error'))
    else asked?.resolve(message.result)
  })
  if (!res.success) throw new Error(res.error)

  return {
    request: (method, params) => {
      if (closed) return Promise.reject(new Error('t:mcp.ended'))
      const n = ++seq
      send({ id: n, method, params })
      return new Promise((resolve, reject) => waiting.set(n, { resolve, reject }))
    },
    notify: method => send({ method }),
    stop: () => { close('t:mcp.ended'); window.codegravity.lspStop(id) }
  }
}

function connectAddress(config: McpServerConfig, onEnd: (reason: string) => void): Connection {
  let session = ''
  let seq = 0
  const post = async (message: object) => {
    const headers: Record<string, string> = { ...config.headers, 'MCP-Protocol-Version': PROTOCOL }
    if (session) headers['Mcp-Session-Id'] = session
    const res = await window.codegravity.mcpHttp(config.url!, headers, { jsonrpc: '2.0', ...message })
    if (res.session) session = res.session
    return res
  }
  return {
    request: async (method, params) => {
      const res = await post({ id: ++seq, method, params })
      if (res.error) throw new Error(res.error)
      // The server forgot this session: the next task opens another.
      if (res.status === 404 && session) onEnd('t:mcp.ended')
      if (res.answer?.error) throw new Error(res.answer.error.message ?? JSON.stringify(res.answer.error))
      if (res.status === 401 || res.status === 403) throw new Error('t:mcp.needsAccess')
      if (!res.status || res.status >= 400 || !res.answer?.result) throw new Error(`HTTP ${res.status}${typeof res.answer === 'string' ? `: ${res.answer}` : ''}`)
      return res.answer.result
    },
    notify: method => { void post({ method }).catch(() => {}) },
    stop: () => {}
  }
}

interface Running {
  config: string
  connection: Promise<Connection>
  stopped: boolean
  /** It worked at some point. */
  worked: boolean
}
const running = new Map<string, Running>()

async function listTools(connection: Connection): Promise<McpTool[]> {
  const tools: McpTool[] = []
  let cursor: string | undefined
  do {
    const page = await connection.request('tools/list', cursor ? { cursor } : {})
    tools.push(...(page.tools ?? []))
    cursor = page.nextCursor
  } while (cursor && tools.length < 1000)
  return tools
}

function start(name: string, config: McpServerConfig) {
  const entry: Running = { config: JSON.stringify(config), connection: null as unknown as Promise<Connection>, stopped: false, worked: false }
  const say = (change: Partial<McpServerState>) => { if (!entry.stopped) report(name, change) }
  report(name, { status: 'starting', error: undefined, tools: [] })
  let opened: Connection | undefined
  const refresh = () => { if (opened) void listTools(opened).then(tools => say({ tools })).catch(() => {}) }
  const open = async () => {
    const onEnd = (error: string) => say({ status: 'error', error, tools: [] })
    opened = config.url ? connectAddress(config, onEnd) : await connectProgram(config, onEnd, refresh)
    await opened.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'CodeGravity', version: __APP_VERSION__ } })
    opened.notify('notifications/initialized')
    say({ status: 'ready', tools: await listTools(opened) })
    entry.worked = true
    return opened
  }
  entry.connection = withLimit(START_MS, open())
  entry.connection.catch((err: Error) => {
    opened?.stop()
    say({ status: 'error', error: err.message, tools: [] })
  })
  running.set(name, entry)
}

function stop(name: string) {
  const entry = running.get(name)
  if (!entry) return
  entry.stopped = true
  running.delete(name)
  void entry.connection.then(c => c.stop(), () => {})
  useMcpStore.setState(s => {
    const servers = { ...s.servers }
    delete servers[name]
    return { servers }
  })
}

/**
 * Starts the servers that are on and stops the rest. Nothing runs until something needs it. One
 * that ended after working is started again; one that never worked, only when the user asks.
 */
export function syncMcp(retryAll = false) {
  const wanted = useSettingsStore.getState().mcpServers
  const { servers } = useMcpStore.getState()
  for (const [name, entry] of [...running]) {
    const config = wanted[name]
    if (!config || config.disabled || JSON.stringify(config) !== entry.config || (servers[name]?.status === 'error' && (retryAll || entry.worked))) stop(name)
  }
  for (const [name, config] of Object.entries(wanted)) {
    if (!config.disabled && !running.has(name)) start(name, config)
  }
}

export function setMcpServers(mcpServers: Record<string, McpServerConfig>) {
  useSettingsStore.setState({ mcpServers })
  void saveConfig(useSettingsStore.getState().toConfig())
  syncMcp()
}

/** The names that the providers accept for a tool are short and plain. */
const clean = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, '_')
let byName = new Map<string, { server: string; tool: string }>()
export const mcpToolOf = (name: string) => byName.get(name)

/** The tools of every server that is on, as the models want them. */
export async function mcpTools(): Promise<ToolSpec[]> {
  syncMcp()
  const starting = [...running.values()].map(r => r.connection.catch(() => {}))
  if (starting.length > 0) await Promise.race([Promise.all(starting), new Promise(done => setTimeout(done, TURN_WAIT_MS))])

  const names = new Map<string, { server: string; tool: string }>()
  const specs: ToolSpec[] = []
  const { servers } = useMcpStore.getState()
  for (const server of Object.keys(servers).sort()) {
    for (const tool of servers[server].tools) {
      let name = `mcp__${clean(server)}__${clean(tool.name)}`.slice(0, MAX_NAME)
      for (let n = 2; names.has(name); n++) name = `${name.slice(0, MAX_NAME - 4)}_${n}`
      names.set(name, { server, tool: tool.name })
      specs.push({ name, description: tool.description ?? tool.name, parameters: { properties: {}, ...tool.inputSchema, type: 'object' } })
    }
  }
  byName = names
  return specs
}

export async function callMcp(name: string, input: Record<string, unknown>): Promise<{ ok: boolean; output: string; images: ChatImage[] }> {
  const found = byName.get(name)
  const entry = found && running.get(found.server)
  if (!entry) return { ok: false, output: 'That tool is not available any more.', images: [] }
  const connection = await entry.connection
  const res = await withLimit(CALL_MS, connection.request('tools/call', { name: found.tool, arguments: input }))
  const images: ChatImage[] = []
  const texts: string[] = []
  for (const part of res.content ?? []) {
    if (part.type === 'text') texts.push(part.text)
    else if (part.type === 'image') images.push({ mime: part.mimeType, data: part.data })
    else if (part.type === 'resource') texts.push(part.resource?.text ?? `[${part.resource?.uri}]`)
    else if (part.type === 'resource_link') texts.push(`${part.name}: ${part.uri}`)
  }
  if (texts.length === 0 && res.structuredContent) texts.push(JSON.stringify(res.structuredContent))
  const text = texts.join('\n')
  return {
    ok: !res.isError,
    output: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[…only the first ${MAX_TEXT} of ${text.length} characters]` : text || (images.length > 0 ? '(an image)' : '(nothing)'),
    images
  }
}

/** Reads what people copy from the page of a server: with or without "mcpServers" (or VS Code's "servers") around it. */
export function parseServers(json: string): Record<string, McpServerConfig> | null {
  let data: any
  try { data = JSON.parse(json) } catch {
    // Copied from the middle of a file, without the braces around.
    try { data = JSON.parse(`{${json.trim().replace(/,$/, '')}}`) } catch { return null }
  }
  const list = data?.mcpServers ?? data?.servers ?? data
  if (!list || typeof list !== 'object' || Array.isArray(list)) return null
  const strings = (value: any) => value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)])) : undefined
  const out: Record<string, McpServerConfig> = {}
  for (const [name, config] of Object.entries<any>(list)) {
    if (typeof config?.url === 'string' && /^https?:\/\//.test(config.url)) out[name] = { url: config.url, headers: strings(config.headers) }
    else if (typeof config?.command === 'string') out[name] = { command: config.command, args: Array.isArray(config.args) ? config.args.map(String) : [], env: strings(config.env) }
    else return null
    if (config.disabled) out[name].disabled = true
  }
  return Object.keys(out).length > 0 ? out : null
}

export const MCP_PRESETS: { name: string; config: McpServerConfig }[] = [
  { name: 'playwright', config: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] } },
  { name: 'context7', config: { url: 'https://mcp.context7.com/mcp' } },
  { name: 'deepwiki', config: { url: 'https://mcp.deepwiki.com/mcp' } }
]
