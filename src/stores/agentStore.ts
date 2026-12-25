import { create } from 'zustand'
import { useSettingsStore, currentApiKey } from './settingsStore'
import { setRevealing, useEditorStore } from './editorStore'
import { useExplorerStore } from './explorerStore'
import { workingModels } from './modelsStore'
import { computeFileDiff, type FileDiff } from '@/utils/diffFile'
import { parseFileBlocks, FILE_BLOCK_SYSTEM_INSTRUCTIONS } from '@/ai/parseFileBlocks'
import { decodeWorkingModel } from '@/ai/providers'
import { saveConfig } from '@/services/ipc-client'
import { joinPath, relativeTo, toWorkspaceRelative } from '@/utils/path'
import type { AiChatResult, ChatMessage, LLMProvider } from '@/types'
import type { TranslationKey } from '@/i18n/translations'

export type AgentMessageKind = 'user' | 'assistant' | 'info' | 'error-api' | 'error'

export interface AgentMessage {
  id: string
  kind: AgentMessageKind
  text: string
  /** Files the model proposed in this turn: told back to it in later turns, since the chat text doesn't include them. */
  proposedFiles?: string[]
}

/**
 * One accepted change-set, kept around (for as long as the app session runs — not persisted to
 * disk) so it can be reviewed later from the "Agent Record" panel. `status` starts at 'applied'
 * (files already hold newContent from `acceptChanges`) and the user makes exactly one final call
 * — Keep or Undo — after which the decision is locked in and the buttons are gone for good.
 */
export interface AgentRecordEntry {
  id: string
  /** Folder the changes were applied in: Undo must write there even if another one is open by then. */
  workspacePath: string
  diffs: FileDiff[]
  timestamp: number
  status: 'applied' | 'kept' | 'undone'
}

/** Single source of truth for the `/`-command autocomplete menu (AgentPanel) and `runCommand` below. */
export const AGENT_COMMANDS: { cmd: string; descKey: string }[] = [
  { cmd: '/init', descKey: 'agent.cmdInit' },
  { cmd: '/refresh', descKey: 'agent.cmdRefresh' },
  { cmd: '/fix', descKey: 'agent.cmdFix' },
  { cmd: '/optimize', descKey: 'agent.cmdOptimize' },
  { cmd: '/rename', descKey: 'agent.cmdRename' },
  { cmd: '/clear', descKey: 'agent.cmdClear' }
]

/** Sentinel error returned by callAgent/callCodeGravityArena when the user hit stop — callers skip the normal error message since `interrupt()` already reported it. */
const INTERRUPTED = '__agent_interrupted__'

/** requestIds currently in flight (used by `interrupt()` to know what to cancel). */
const activeRequestIds = new Set<string>()
/** requestIds the user explicitly told to stop — checked once their call settles. */
const abortedByUser = new Set<string>()

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', zh: 'Simplified Chinese',
  hi: 'Hindi', ar: 'Arabic', ru: 'Russian', ja: 'Japanese', ko: 'Korean', it: 'Italian', tr: 'Turkish', id: 'Indonesian'
}

let seq = 0
function nextId() { return String(++seq) }

/** Builds a translated-message payload. Rendered via `t(key)` + optional raw suffix (see AgentPanel). */
function tmsg(key: TranslationKey, raw?: string) {
  return raw !== undefined ? `t:${key}:${raw}` : `t:${key}`
}

interface AgentState {
  messages: AgentMessage[]
  busy: boolean
  projectInitialized: boolean
  projectSummary: string | null
  pendingDiffs: FileDiff[] | null
  /** Folder `pendingDiffs` was computed against. */
  pendingRoot: string
  recordHistory: AgentRecordEntry[]
  /** `${provider}::${model}` keys currently awaiting a response — drives the blue "thinking" dot. Ephemeral, never persisted. */
  pendingModels: Record<string, true>

  syncWorkspace: (workspacePath: string) => Promise<void>
  clear: () => void
  send: (raw: string) => Promise<void>
  acceptChanges: () => Promise<void>
  rejectChanges: () => void
  /** One-shot: confirms a still-'applied' record entry as kept. No-op once already decided. */
  keepRecordEntry: (id: string) => Promise<void>
  /** One-shot: reverts a still-'applied' record entry's files back to their pre-change content. No-op once already decided. */
  undoRecordEntry: (id: string) => Promise<void>
  /** Cancels every in-flight call for the current turn (a single model, or a whole CodeGravity-Code round). */
  interrupt: () => void
}

function push(kind: AgentMessageKind, text: string, proposedFiles?: string[]) {
  useAgentStore.setState(s => ({ messages: [...s.messages, { id: nextId(), kind, text, proposedFiles }] }))
}

/**
 * The conversation as the API expects it: starting with the user and strictly alternating roles
 * (several providers reject anything else), so consecutive turns of one side are merged.
 * Slash commands aren't part of it — each one sends its own full instruction.
 */
function apiHistory(messages: AgentMessage[], instruction?: string): ChatMessage[] {
  const turns: ChatMessage[] = []
  function add(role: ChatMessage['role'], content: string) {
    const last = turns[turns.length - 1]
    if (last?.role === role) last.content += `\n\n${content}`
    else if (last || role === 'user') turns.push({ role, content })
  }

  for (const m of messages) {
    if (m.kind === 'user' && !m.text.startsWith('/')) add('user', m.text)
    if (m.kind === 'assistant') add('assistant', m.text)
    if (m.proposedFiles) add('assistant', `[I proposed changes to: ${m.proposedFiles.join(', ')}]`)
  }
  if (instruction) add('user', instruction)
  return turns
}

/** A file as the user currently sees it: the tab's content if it's open (it may have unsaved edits), else what's on disk. */
async function readCurrentContent(absPath: string): Promise<{ content: string; exists: boolean; isBinary: boolean }> {
  const open = useEditorStore.getState().openFiles.find(f => f.path === absPath && f.kind === 'text')
  if (open) return { content: open.content, exists: true, isBinary: false }
  const res = await window.codegravity.fsReadFile(absPath)
  return { content: res.success ? res.content : '', exists: res.success, isBinary: res.isBinary ?? false }
}

/** Keeps the original file's line endings and final newline, so a change doesn't mark every line as modified. */
function matchFileStyle(content: string, original: string): string {
  let out = content.replace(/\r\n/g, '\n')
  if (out && !out.endsWith('\n') && (!original || original.endsWith('\n'))) out += '\n'
  return original.includes('\r\n') ? out.replace(/\n/g, '\r\n') : out
}

/** Whether the selected provider can take a request; if not, tells the user what's missing. */
function providerReady(): boolean {
  const settings = useSettingsStore.getState()
  if (settings.provider === 'working' && !workingModelReady() || settings.provider === 'codegravity' && workingPairs().length === 0) {
    push('info', tmsg('agent.noWorkingModels'))
    return false
  }
  const needsKey = !['working', 'codegravity', 'ollama'].includes(settings.provider)
  if (needsKey && !currentApiKey(settings).trim()) { push('error-api', ''); return false }
  return true
}

/**
 * Writes a set of files and brings their open tabs in line. Returns the ones that couldn't be
 * written. `content: null` deletes the file.
 */
async function writeFiles(root: string, files: { path: string; content: string | null }[], animate = false): Promise<string[]> {
  const failed: string[] = []
  for (const { path, content } of files) {
    const abs = joinPath(root, path)
    const editor = useEditorStore.getState()
    const res = content === null ? await window.codegravity.fsDelete(abs) : await window.codegravity.fsWriteFile(abs, content)
    if (!res.success) { failed.push(path); continue }
    if (content === null) { editor.closeFileEverywhere(abs); continue }
    if (!editor.openFiles.some(f => f.path === abs)) continue
    // Full content is on disk already — the typewriter effect is purely a visual reveal in the
    // open editor pane, never a source of truth for what got saved.
    if (animate) void typewriterReveal(abs, content)
    else { editor.setFileContentSilent(abs, content); editor.markClean(abs) }
  }
  // Picks up any file just created or removed without the user hitting refresh.
  void useExplorerStore.getState().refresh()
  return failed
}

interface ArenaCandidate { provider: LLMProvider; model: string; text: string; truncated?: boolean }

/**
 * CodeGravity-Code used to fire the request at EVERY verified working model with no cap
 * and no per-call timeout beyond the main process's generic 60s — with more than a couple
 * of models configured, a single slow/free-tier one could stall the whole round for a full
 * minute, and the judge step then re-sent every full candidate response as context (easily
 * ballooning token usage on long answers like a /init PROJECT.md draft or a full file
 * rewrite). These three caps are the fix: fewer competitors, a hard per-call time budget
 * enforced via real cancellation (not just ignoring a late reply), and a trimmed judge prompt.
 */
export const ARENA_MAX_MODELS = 4
const ARENA_TIMEOUT_MS = 20_000
const ARENA_JUDGE_PREVIEW_CHARS = 4000

/** All currently-verified provider+model pairs, decoded back from the "working models" list. */
function workingPairs(): { provider: LLMProvider; model: string }[] {
  return workingModels(useSettingsStore.getState().modelStatus)
    .map(m => decodeWorkingModel(m.id))
    .filter((p): p is { provider: LLMProvider; model: string } => p !== null)
}

/**
 * Updates a model's health dot from a call's outcome. Running out of time says nothing about the
 * model or the key — it may just be slow — so the dot stays as it was. A refusal is about that one
 * request: the model did answer. Any other failure is an explicit rejection (bad key, no credits,
 * unknown model…) and turns it red.
 */
export function recordModelResult(provider: LLMProvider, model: string, res: { success: boolean; error?: string }) {
  if (res.error === 't:agent.timeout') return
  const ok = res.success || res.error === 't:agent.refused'
  useSettingsStore.getState().setModelStatus(provider, model, ok ? 'ok' : 'error')
}

function pendingKey(provider: LLMProvider, model: string) {
  return `${provider}::${model}`
}

/** Flags a specific provider+model as currently awaiting a response (or clears it) — the source of the blue "thinking" dot. */
export function markPending(provider: LLMProvider, model: string, pending: boolean) {
  useAgentStore.setState(s => {
    const next = { ...s.pendingModels }
    if (pending) next[pendingKey(provider, model)] = true
    else delete next[pendingKey(provider, model)]
    return { pendingModels: next }
  })
}

/** Same "working models" indirection as `getDisplayModelStatus` — resolves the pseudo-provider back to the real provider+model before checking. */
export function isModelPending(pendingModels: Record<string, true>, provider: LLMProvider, model: string): boolean {
  if (provider === 'working') {
    const decoded = decodeWorkingModel(model)
    return decoded ? !!pendingModels[pendingKey(decoded.provider, decoded.model)] : false
  }
  return !!pendingModels[pendingKey(provider, model)]
}

/**
 * Fires one aiChat call under a tracked requestId, so `interrupt()` can find and cancel it.
 * With `timeoutMs`, also self-aborts if that call runs long — used to give arena participants
 * a hard time budget so one slow model can't stall the whole round.
 */
async function trackedAiChat(req: Parameters<typeof window.codegravity.aiChat>[0], timeoutMs?: number) {
  const requestId = crypto.randomUUID()
  activeRequestIds.add(requestId)
  const timer = timeoutMs ? setTimeout(() => { void window.codegravity.aiAbort(requestId) }, timeoutMs) : undefined
  const res: AiChatResult = await window.codegravity.aiChat({ ...req, requestId })
    .catch(err => ({ success: false, content: '', error: String(err) }))
  if (timer) clearTimeout(timer)
  activeRequestIds.delete(requestId)
  const wasAborted = abortedByUser.delete(requestId)
  return { res, wasAborted }
}

/**
 * Asks one of the candidates to pick the best answer among the field, and returns that
 * answer (or null if the user interrupted mid-judging). Judging is itself a real
 * chat call (so it also updates that model's status) — if it fails or gives an unparsable
 * reply, falls back to the first candidate rather than losing the round entirely.
 */
async function judgeCandidates(candidates: ArenaCandidate[], history: ChatMessage[]): Promise<ArenaCandidate | null> {
  const sorted = [...candidates].sort((a, b) => `${a.provider}:${a.model}`.localeCompare(`${b.provider}:${b.model}`))
  const judge = sorted[0]
  const letters = sorted.map((_, i) => String.fromCharCode(65 + i))
  const lastUserMessage = history[history.length - 1]?.content ?? ''

  // Judging only needs enough of each answer to compare them, not the full text (which can
  // be huge — e.g. a full PROJECT.md draft or a whole rewritten file) — the winning candidate
  // is still returned in full below, this trim only shrinks what the judge itself has to read.
  const prompt = [
    'Several AI models answered the same request below. Reply with ONLY the single letter of the best response — no explanation, no extra text.',
    '',
    `Request:\n${lastUserMessage.slice(0, 2000)}`,
    ...sorted.map((c, i) => `Response ${letters[i]}:\n${c.text.slice(0, ARENA_JUDGE_PREVIEW_CHARS)}`)
  ].join('\n\n')

  const state = useSettingsStore.getState()
  markPending(judge.provider, judge.model, true)
  const { res: judgeRes, wasAborted } = await trackedAiChat({
    provider: judge.provider,
    apiKey: state.apiKeys[judge.provider] ?? '',
    model: judge.model,
    messages: [{ role: 'user', content: prompt }]
  }, ARENA_TIMEOUT_MS)
  markPending(judge.provider, judge.model, false)
  if (wasAborted) return null
  recordModelResult(judge.provider, judge.model, judgeRes)

  if (judgeRes.success) {
    const picked = judgeRes.content.trim().toUpperCase().match(/\b[A-Z]\b/)?.[0]
    const idx = picked ? letters.indexOf(picked) : -1
    if (idx !== -1) return sorted[idx]
  }
  return sorted[0]
}

/**
 * CodeGravity-Code isn't a model — it fires the same request at every currently-verified
 * working model in parallel, then (when more than one answers) has one of them judge the
 * field and returns whichever response won. Each participant's own status still updates
 * against its real provider, same as picking it individually would.
 */
async function callCodeGravityArena(system: string, history: ChatMessage[]): Promise<AiChatResult> {
  const pairs = workingPairs().slice(0, ARENA_MAX_MODELS)
  if (pairs.length === 0) {
    return { success: false, content: '', error: tmsg('agent.noArenaModels') }
  }

  const state = useSettingsStore.getState()
  const results = await Promise.all(pairs.map(async ({ provider, model }) => {
    markPending(provider, model, true)
    const { res, wasAborted } = await trackedAiChat({ provider, apiKey: state.apiKeys[provider] ?? '', model, system, messages: history }, ARENA_TIMEOUT_MS)
    markPending(provider, model, false)
    if (!wasAborted) recordModelResult(provider, model, res)
    return { provider, model, res, wasAborted }
  }))
  void saveConfig(useSettingsStore.getState().toConfig())

  if (results.some(r => r.wasAborted)) {
    return { success: false, content: '', error: INTERRUPTED }
  }

  const answered: ArenaCandidate[] = results
    .filter(r => r.res.success && r.res.content.trim())
    .map(r => ({ provider: r.provider, model: r.model, text: r.res.content, truncated: r.res.truncated }))
  // A cut-off answer only competes when there's no complete one.
  const complete = answered.filter(c => !c.truncated)
  const candidates = complete.length > 0 ? complete : answered

  if (candidates.length === 0) {
    return { success: false, content: '', error: tmsg('agent.arenaAllFailed') }
  }
  if (candidates.length === 1) {
    return { success: true, content: candidates[0].text, truncated: candidates[0].truncated }
  }

  const winner = await judgeCandidates(candidates, history)
  void saveConfig(useSettingsStore.getState().toConfig())
  if (winner === null) return { success: false, content: '', error: INTERRUPTED }
  return { success: true, content: winner.text, truncated: winner.truncated }
}

/**
 * Every AI call funnels through here, so this is the single place to record whether a
 * model actually answered. When the "working models" pseudo-provider is selected, the
 * picked entry is a `provider::model` pair — decode it back to the real provider/key
 * before calling out, so status keeps being tracked against the real provider (a model
 * that starts failing here turns red under its real provider and drops out of this list).
 * "CodeGravity-Code" delegates entirely to `callCodeGravityArena` instead of a single call.
 */
async function callAgent(system: string, history: ChatMessage[]): Promise<AiChatResult> {
  if (useSettingsStore.getState().provider === 'codegravity') {
    return callCodeGravityArena(system, history)
  }

  const state = useSettingsStore.getState()
  let provider = state.provider
  let model = state.model
  let apiKey = currentApiKey(state)

  if (provider === 'working') {
    const decoded = decodeWorkingModel(model)
    if (!decoded) return { success: false, content: '', error: tmsg('agent.noWorkingModelSelected') }
    provider = decoded.provider
    model = decoded.model
    apiKey = state.apiKeys[provider] ?? ''
  }

  markPending(provider, model, true)
  const { res, wasAborted } = await trackedAiChat({ provider, apiKey, model, system, messages: history })
  markPending(provider, model, false)
  if (wasAborted) return { success: false, content: '', error: INTERRUPTED }
  recordModelResult(provider, model, res)
  void saveConfig(useSettingsStore.getState().toConfig())
  return res
}

/** Whether the "working models" provider currently has a valid real model selected. */
function workingModelReady(): boolean {
  return decodeWorkingModel(useSettingsStore.getState().model) !== null
}

function baseSystemPrompt(): string {
  const language = useSettingsStore.getState().language
  const nickname = useSettingsStore.getState().nickname.trim()
  const projectSummary = useAgentStore.getState().projectSummary
  const parts = [
    'You are the AI coding agent embedded in the CodeGravity code editor.',
    FILE_BLOCK_SYSTEM_INSTRUCTIONS,
    `Respond in ${LANGUAGE_NAMES[language] ?? 'English'}.`
  ]
  if (nickname) parts.push(`Address the user as "${nickname}" whenever you refer to them directly (e.g. greetings, "you").`)
  if (projectSummary) parts.push(`Here is PROJECT.md, a summary of the current project:\n\n${projectSummary}`)
  return parts.join('\n\n')
}

/**
 * Dedicated system prompt for /init and /refresh — deliberately WITHOUT "You are the agent
 * embedded in the CodeGravity code editor" and without the (possibly stale, from a previously
 * opened project) PROJECT.md summary that `baseSystemPrompt` injects. Both of those were
 * bleeding into the analysis: a model told up front "the current project is CodeGravity" (or
 * shown an old, unrelated PROJECT.md as "the current project") would sometimes describe THAT
 * instead of the actual file tree given in the user prompt — producing a PROJECT.md about the
 * editor itself rather than whatever project was actually open.
 */
function projectAnalysisSystemPrompt(): string {
  const language = useSettingsStore.getState().language
  return [
    'You are a senior software engineer analyzing an unfamiliar codebase.',
    'Base your analysis strictly on the file tree and file contents given in the user message below — they are the only source of truth about this project.',
    `Respond in ${LANGUAGE_NAMES[language] ?? 'English'}.`
  ].join(' ')
}

/**
 * Reveals `fullText` into an already-open editor tab a chunk at a time, so an accepted AI
 * change appears to be typed live instead of popping in all at once. Purely visual — the
 * real file was already written to disk before this runs — so it uses the "silent" content
 * setter (no dirty flag) and finishes by marking the tab clean regardless of interim state.
 */
async function typewriterReveal(path: string, fullText: string) {
  const STEPS = 60
  const REVEAL_DELAY_MS = 12
  const chunkSize = Math.max(1, Math.ceil(fullText.length / STEPS))

  setRevealing(path, true)
  try {
    for (let i = chunkSize; i < fullText.length; i += chunkSize) {
      useEditorStore.getState().setFileContentSilent(path, fullText.slice(0, i))
      await new Promise(r => setTimeout(r, REVEAL_DELAY_MS))
    }
    useEditorStore.getState().setFileContentSilent(path, fullText)
    useEditorStore.getState().markClean(path)
  } finally {
    setRevealing(path, false)
  }
}

const MAX_CONTEXT_FILE_CHARS = 60_000

/**
 * Free chat can ask for changes to "this file", and the model has to answer with the complete new
 * content — which it can only get right if it has seen the current one.
 */
function activeFileContext(workspacePath: string): string {
  const { openFiles, activePane, activeFilePath, splitActiveFilePath } = useEditorStore.getState()
  const active = openFiles.find(f => f.path === (activePane === 'split' ? splitActiveFilePath : activeFilePath))
  if (!active || active.kind !== 'text' || active.content.length > MAX_CONTEXT_FILE_CHARS) return ''
  const rel = relativeTo(workspacePath, active.path)
  return rel ? `\n\nThe user currently has this file open in the editor:\n<<<FILE: ${rel}>>>\n${active.content}\n<<<END_FILE>>>` : ''
}

/** Runs the file-change request/response cycle shared by /fix, /optimize (with their own `instruction`) and free chat (whose message is already the last one in the history). */
async function requestFileChange(instruction?: string) {
  const workspacePath = useSettingsStore.getState().workspacePath
  const system = baseSystemPrompt() + (instruction ? '' : activeFileContext(workspacePath))
  useAgentStore.setState({ busy: true })
  const res = await callAgent(system, apiHistory(useAgentStore.getState().messages, instruction))

  // `interrupt()` already pushed its own message and reset busy — and by now the user may have
  // started another request, whose busy state must not be touched.
  if (res.error === INTERRUPTED) return
  useAgentStore.setState({ busy: false })

  if (!res.success) {
    push('error', res.error || tmsg('agent.requestFailed'))
    return
  }

  const { text, files } = parseFileBlocks(res.content)
  const diffs: FileDiff[] = []
  const outside: string[] = []
  for (const f of files) {
    const rel = toWorkspaceRelative(workspacePath, f.path)
    if (!rel) { outside.push(f.path); continue }
    const current = await readCurrentContent(joinPath(workspacePath, rel))
    if (current.isBinary) continue
    const updated = matchFileStyle(f.content, current.content)
    if (current.exists && updated === current.content) continue
    diffs.push(computeFileDiff(rel, current.content, updated, !current.exists))
  }

  const proposed = diffs.length > 0 ? diffs.map(d => d.path) : undefined
  if (text) push('assistant', text, proposed)
  else if (proposed) push('info', tmsg('proposed.title', proposed.join(', ')), proposed)
  if (outside.length > 0) push('error', tmsg('agent.outsideWorkspace', outside.join(', ')))
  if (res.truncated) push('error', tmsg('agent.truncated'))
  if (diffs.length > 0) useAgentStore.setState({ pendingDiffs: diffs, pendingRoot: workspacePath })
  else if (!text && outside.length === 0 && !res.truncated) push('info', tmsg('agent.noChangesProposed'))
}

export const useAgentStore = create<AgentState>((_set, get) => ({
  messages: [],
  busy: false,
  projectInitialized: false,
  projectSummary: null,
  pendingDiffs: null,
  pendingRoot: '',
  recordHistory: [],
  pendingModels: {},

  syncWorkspace: async (workspacePath) => {
    // Changes proposed for another folder make no sense in this one.
    if (get().pendingDiffs && get().pendingRoot !== workspacePath) useAgentStore.setState({ pendingDiffs: null })
    if (!workspacePath) {
      useAgentStore.setState({ projectInitialized: false, projectSummary: null })
      return
    }
    const res = await window.codegravity.fsReadFile(joinPath(workspacePath, 'PROJECT.md'))
    if (useSettingsStore.getState().workspacePath !== workspacePath) return
    if (res.success && !res.isBinary) {
      useAgentStore.setState({ projectInitialized: true, projectSummary: res.content })
    } else {
      useAgentStore.setState({ projectInitialized: false, projectSummary: null })
    }
  },

  clear: () => useAgentStore.setState({ messages: [], pendingDiffs: null }),

  send: async (raw) => {
    const text = raw.trim()
    if (!text) return

    const workspacePath = useSettingsStore.getState().workspacePath

    if (text.startsWith('/')) {
      await runCommand(text, workspacePath)
      return
    }

    push('user', text)

    if (!workspacePath) { push('info', tmsg('agent.noWorkspace')); return }
    if (!get().projectInitialized) { push('info', tmsg('agent.mustInit')); return }
    if (!providerReady()) return

    await requestFileChange()
  },

  acceptChanges: async () => {
    const { pendingDiffs, pendingRoot } = get()
    if (!pendingDiffs) return
    useAgentStore.setState({ pendingDiffs: null })

    const failed = await writeFiles(pendingRoot, pendingDiffs.map(d => ({ path: d.path, content: d.newContent })), true)
    const applied = pendingDiffs.filter(d => !failed.includes(d.path))
    if (failed.length > 0) push('error', tmsg('agent.writeFailed', failed.join(', ')))
    if (applied.length === 0) return
    useAgentStore.setState(s => ({
      recordHistory: [{ id: nextId(), workspacePath: pendingRoot, diffs: applied, timestamp: Date.now(), status: 'applied' }, ...s.recordHistory]
    }))
    push('info', tmsg('agent.changesApplied'))
  },

  rejectChanges: () => {
    useAgentStore.setState({ pendingDiffs: null })
    push('info', tmsg('agent.changesRejected'))
  },

  // The files already hold the new content; writing it again would wipe any edit made since.
  keepRecordEntry: async (id) => {
    useAgentStore.setState(s => ({
      recordHistory: s.recordHistory.map(e => e.id === id && e.status === 'applied' ? { ...e, status: 'kept' } : e)
    }))
  },

  undoRecordEntry: async (id) => {
    const entry = get().recordHistory.find(e => e.id === id)
    if (!entry || entry.status !== 'applied') return

    const failed = await writeFiles(entry.workspacePath, entry.diffs.map(d => ({ path: d.path, content: d.isNew ? null : d.oldContent })))
    if (failed.length > 0) push('error', tmsg('agent.writeFailed', failed.join(', ')))
    if (failed.length === entry.diffs.length) return
    useAgentStore.setState(s => ({
      recordHistory: s.recordHistory.map(e => e.id === id ? { ...e, status: 'undone' } : e)
    }))
    push('info', tmsg('agent.changesUndone'))
  },

  interrupt: () => {
    const ids = [...activeRequestIds]
    if (ids.length === 0) return
    ids.forEach(id => abortedByUser.add(id))
    activeRequestIds.clear()
    void Promise.all(ids.map(id => window.codegravity.aiAbort(id)))
    useAgentStore.setState({ busy: false, pendingModels: {} })
    push('info', tmsg('agent.interrupted'))
  }
}))

async function runCommand(raw: string, workspacePath: string) {
  const [cmd, ...rest] = raw.slice(1).split(/\s+/)
  const arg = rest.join(' ')

  if (cmd === 'clear') {
    useAgentStore.getState().clear()
    return
  }

  if (cmd === 'init' || cmd === 'refresh') {
    if (!workspacePath) { push('info', tmsg('agent.noWorkspace')); return }
    push('user', raw)
    if (!providerReady()) return
    push('info', tmsg(cmd === 'init' ? 'agent.initScanning' : 'agent.refreshScanning'))
    useAgentStore.setState({ busy: true })

    const scan = await window.codegravity.fsScanProject(workspacePath)
    if (!scan.success) {
      useAgentStore.setState({ busy: false })
      push('error', tmsg('agent.scanFailed', scan.error ?? ''))
      return
    }

    const keyFilesText = scan.keyFiles.map(f => `--- ${f.path} ---\n${f.content}`).join('\n\n')
    const prompt = [
      'Analyze this project and write a PROJECT.md summary in Markdown covering:',
      '1. A one-paragraph overview of what the project is.',
      '2. Folder structure (based on the file tree below).',
      '3. Technologies/stack used (infer from key files like package.json).',
      '4. Main files and what each one is responsible for.',
      '',
      'Respond with ONLY the Markdown content for PROJECT.md, no <<<FILE>>> wrapper, no extra commentary.',
      '',
      'File tree (dependency/build folders already excluded):',
      scan.tree.slice(0, 12000),
      '',
      'Key files:',
      keyFilesText.slice(0, 8000)
    ].join('\n')

    const res = await callAgent(projectAnalysisSystemPrompt(), [{ role: 'user', content: prompt }])
    if (res.error === INTERRUPTED) return
    useAgentStore.setState({ busy: false })

    const summary = res.content.trim()
    if (!res.success || !summary) {
      push('error', res.error || tmsg('agent.requestFailed'))
      return
    }

    const writeRes = await window.codegravity.fsWriteFile(joinPath(workspacePath, 'PROJECT.md'), summary + '\n')
    if (!writeRes.success) {
      push('error', tmsg('agent.writeProjectFailed', writeRes.error ?? ''))
      return
    }

    if (useSettingsStore.getState().workspacePath === workspacePath) {
      useAgentStore.setState({ projectInitialized: true, projectSummary: summary })
    }
    void useExplorerStore.getState().refresh()
    push('info', tmsg(cmd === 'init' ? 'agent.initDone' : 'agent.refreshDone'))
    return
  }

  if (cmd === 'rename') {
    push('user', raw)
    if (!workspacePath) { push('info', tmsg('agent.noWorkspace')); return }
    await renameEverywhere(arg, workspacePath)
    return
  }

  if (cmd !== 'fix' && cmd !== 'optimize') {
    push('error', tmsg('agent.unknownCommand', cmd))
    return
  }

  // /fix and /optimize require an initialized project + a configured API key.
  push('user', raw)
  if (!workspacePath) { push('info', tmsg('agent.noWorkspace')); return }
  if (!useAgentStore.getState().projectInitialized) { push('info', tmsg('agent.mustInit')); return }
  if (!providerReady()) return

  const { openFiles, activePane, activeFilePath, splitActiveFilePath } = useEditorStore.getState()
  const active = openFiles.find(f => f.path === (activePane === 'split' ? splitActiveFilePath : activeFilePath))
  if (!active || active.kind !== 'text') { push('info', tmsg('agent.noActiveFile')); return }

  const relPath = relativeTo(workspacePath, active.path) || active.path
  push('info', tmsg(cmd === 'fix' ? 'agent.fixThinking' : 'agent.optimizeThinking', relPath))

  const goal = cmd === 'fix'
    ? 'Find and fix any bugs or errors in this file. Return the corrected full file using the <<<FILE>>> format.'
    : 'Look for performance improvements in this file and apply them. Return the improved full file using the <<<FILE>>> format.'
  await requestFileChange(`${goal}\n\n<<<FILE: ${relPath}>>>\n${active.content}\n<<<END_FILE>>>`)
}

/** Splits "/rename" arguments: "old por new", with por / by / to / an arrow / any other single word (or nothing) in between. */
function parseRename(arg: string): { oldName: string; newName: string } | null {
  const match = /^(.+?)\s+(?:por|by|to|→|->|=>)\s+(.+)$/i.exec(arg.trim()) ?? /^(\S+)\s+(?:\S+\s+)?(\S+)$/.exec(arg.trim())
  return match && { oldName: match[1].trim(), newName: match[2].trim() }
}

/** /rename: a plain whole-word replacement across the workspace, proposed as a diff. No AI (nor API key) involved. */
async function renameEverywhere(arg: string, workspacePath: string) {
  const names = parseRename(arg)
  if (!names) { push('info', tmsg('agent.renameUsage')); return }
  const { oldName, newName } = names

  push('info', tmsg('agent.renameSearching', oldName))
  useAgentStore.setState({ busy: true })
  const diffs: FileDiff[] = []
  try {
    // No practical cap: a rename that silently skips some files would break the project.
    const found = await window.codegravity.searchInFiles(oldName, workspacePath, 1_000_000)
    // Like \b, but also right for names with accents or a "$".
    const wholeWord = new RegExp(`(?<![\\p{L}\\p{N}_$])${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_$])`, 'gu')

    for (const abs of new Set(found.results.map(r => r.file))) {
      const current = await readCurrentContent(abs)
      if (!current.exists || current.isBinary) continue
      const updated = current.content.replace(wholeWord, () => newName)
      if (updated !== current.content) diffs.push(computeFileDiff(relativeTo(workspacePath, abs) || abs, current.content, updated))
    }
  } finally {
    useAgentStore.setState({ busy: false })
  }

  if (diffs.length === 0) { push('info', tmsg('agent.renameNoMatches', oldName)); return }
  push('info', tmsg('agent.renameFoundIn', String(diffs.length)))
  useAgentStore.setState({ pendingDiffs: diffs, pendingRoot: workspacePath })
}
