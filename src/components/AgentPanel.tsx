import { useState, useRef, useEffect } from 'react'
import { Bot, Send, Square, ChevronDown, Check, ImagePlus, X } from 'lucide-react'
import { useSettingsStore, getDisplayModelStatus } from '@/stores/settingsStore'
import { useEditorStore } from '@/stores/editorStore'
import { useAgentStore, AGENT_COMMANDS, ARENA_MAX_MODELS, isModelPending, type AgentMessage } from '@/stores/agentStore'
import { useModelsStore, modelsFor, workingModels } from '@/stores/modelsStore'
import { TIERED_PROVIDERS } from '@/ai/providers'
import { formatMoney, formatTokens, NOTHING, thisMonth } from '@/ai/chat'
import { imageUrl, MAX_IMAGES, readImage } from '@/ai/images'
import { mcpToolOf } from '@/ai/mcp'
import type { ChatImage } from '@/types'
import { saveConfig } from '@/services/ipc-client'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import type { TranslationKey } from '@/i18n/translations'
import ProposedChangesDialog from './ProposedChangesDialog'
import ModelStatusDot from './ModelStatusDot'
import AgentStep, { useSeconds, verbKey } from './AgentStep'
import AgentPermissions from './AgentPermissions'

function useMessageText() {
  const t = useT()
  return (raw: string): string => renderMessage(t, raw)
}

function ModelPicker() {
  const t = useT()
  const provider = useSettingsStore(s => s.provider)
  const model    = useSettingsStore(s => s.model)
  const setModel = useSettingsStore(s => s.setModel)
  const apiKeys    = useSettingsStore(s => s.apiKeys)
  const paidTier   = useSettingsStore(s => s.paidTier)
  const setPaidTier = useSettingsStore(s => s.setPaidTier)
  const modelStatus = useSettingsStore(s => s.modelStatus)
  const pendingModels = useAgentStore(s => s.pendingModels)
  const liveModels    = useModelsStore(s => s.byProvider)
  const refreshModels = useModelsStore(s => s.refresh)
  const [open, setOpen] = useState(false)

  const isArena = provider === 'codegravity'
  const models = provider === 'working' || isArena ? workingModels(modelStatus) : modelsFor(provider, liveModels)
  const current = models.find(m => m.id === model)
  const isTiered = TIERED_PROVIDERS.includes(provider)
  const isPaid = paidTier[provider] ?? false

  /** Blue "thinking" dot takes priority over the last known ok/error health while a call is actually in flight. */
  function displayStatus(id: string) {
    return isModelPending(pendingModels, provider, id) ? 'pending' : getDisplayModelStatus(modelStatus, provider, id)
  }

  useEffect(() => { void refreshModels(provider, 5 * 60_000) }, [provider, refreshModels])

  function toggleOpen() {
    if (!open) void refreshModels(provider, 5 * 60_000)
    setOpen(!open)
  }

  function choose(id: string) {
    setModel(id)
    setOpen(false)
    void saveConfig(useSettingsStore.getState().toConfig())
  }

  function choosePlan(paid: boolean) {
    setPaidTier(provider, paid)
    void saveConfig(useSettingsStore.getState().toConfig())
    void refreshModels(provider)
  }

  return (
    <div className="relative">
      <button
        onClick={toggleOpen}
        className="flex items-center gap-1.5 text-[10px] text-fg-muted hover:text-fg-primary transition-colors uppercase"
      >
        {isArena ? (
          <>{t('settings.arenaBadge')} ({Math.min(models.length, ARENA_MAX_MODELS)})</>
        ) : (
          <>
            <ModelStatusDot status={displayStatus(model)} />
            {current?.label ?? (model || '—')}
          </>
        )}
        <ChevronDown size={11} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-20 min-w-[180px] max-h-72 overflow-y-auto bg-bg-secondary border border-border-color rounded shadow-xl py-1">
            {isTiered && (
              <div className="flex gap-1 px-2 py-1.5 border-b border-border-color mb-1">
                <button
                  onClick={() => choosePlan(false)}
                  className={`flex-1 py-1 rounded text-[10px] normal-case transition-colors ${
                    !isPaid ? 'bg-accent-blue/15 text-accent-blue' : 'text-fg-muted hover:text-fg-primary'
                  }`}
                >
                  {t('settings.planFree')}
                </button>
                <button
                  onClick={() => choosePlan(true)}
                  className={`flex-1 py-1 rounded text-[10px] normal-case transition-colors ${
                    isPaid ? 'bg-accent-blue/15 text-accent-blue' : 'text-fg-muted hover:text-fg-primary'
                  }`}
                >
                  {t('settings.planPaid')}
                </button>
              </div>
            )}
            {isArena && (
              <p className="px-3 py-1.5 text-[11px] text-fg-muted normal-case border-b border-border-color mb-1">
                {t('settings.arenaModelInfo')}
              </p>
            )}
            {models.length === 0 && (
              <p className="px-3 py-1.5 text-xs text-fg-muted normal-case">
                {provider === 'working' || isArena
                  ? t('settings.noWorkingModelsYet')
                  : isTiered && apiKeys[provider] ? t('settings.noFreeModels') : t('settings.ollamaFolderHint')}
              </p>
            )}
            {models.map(m => (
              isArena ? (
                <div key={m.id} className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-fg-secondary">
                  <ModelStatusDot status={displayStatus(m.id)} />
                  <span className="truncate normal-case">{m.label}</span>
                </div>
              ) : (
                <button
                  key={m.id}
                  onClick={() => choose(m.id)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-fg-primary hover:bg-bg-selection transition-colors"
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate normal-case">
                    <ModelStatusDot status={displayStatus(m.id)} />
                    {m.label}
                  </span>
                  {m.id === model && <Check size={12} className="text-accent-blue shrink-0" />}
                </button>
              )
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function MessageBubble({ m }: { m: AgentMessage }) {
  const t = useT()
  const renderText = useMessageText()
  const setSettingsOpen = useEditorStore(s => s.setSettingsOpen)

  if (m.kind === 'step') return <AgentStep m={m} />
  if (m.kind === 'usage') return <UsageLine usage={m.usage!} />
  if (m.kind === 'note') return <p className="max-w-[90%] px-1 text-xs italic text-fg-muted break-words whitespace-pre-wrap">{m.text}</p>
  if (m.kind === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] bg-accent-blue/15 border border-accent-blue/30 rounded-lg px-3 py-1.5 text-xs text-fg-primary break-words whitespace-pre-wrap">
          {m.images && (
            <div className="flex flex-wrap gap-1.5 mb-1">
              {m.images.map((image, i) => <img key={i} src={imageUrl(image)} alt="" className="max-h-28 max-w-full rounded" />)}
            </div>
          )}
          {m.text}
        </div>
      </div>
    )
  }
  if (m.kind === 'assistant') {
    return (
      <div className="max-w-[90%] bg-bg-tertiary border border-border-color rounded-lg px-3 py-1.5 text-xs text-fg-primary break-words whitespace-pre-wrap">
        {m.text}
      </div>
    )
  }
  if (m.kind === 'info') {
    return (
      <div className="max-w-[90%] bg-bg-tertiary border border-border-color rounded-lg px-3 py-1.5 text-xs text-fg-secondary">
        {renderText(m.text)}
      </div>
    )
  }
  if (m.kind === 'error') {
    return (
      <div className="max-w-[90%] bg-error/10 border border-error/40 rounded-lg px-3 py-1.5 text-xs text-error break-words">
        {renderText(m.text)}
      </div>
    )
  }
  // error-api: missing API key, with a link that opens Settings
  return (
    <div className="max-w-[90%] bg-error/10 border border-error/40 rounded-lg px-3 py-1.5 text-xs leading-relaxed">
      <span className="text-error">
        {t('agent.missingApiPrefix')}{' '}
        <button onClick={() => setSettingsOpen(true)} className="underline font-medium hover:opacity-80">
          {t('agent.settingsLink')}
        </button>
      </span>
    </div>
  )
}

/** What the model is doing, as it does it: what it says so far, and the tool it is preparing. */
function LiveBubble() {
  const t = useT()
  const live = useAgentStore(s => s.live)
  const elapsed = useSeconds(live?.since, !!live)
  const mcp = live?.tool ? mcpToolOf(live.tool) : undefined
  const doing = live?.tool ? `${t(verbKey(live.tool, false))} ${mcp ? `${mcp.server} · ${mcp.tool}` : live.path}`.trim() : t('agent.thinking').replace(/…$/, '')

  return (
    <>
      {live?.note.trim() && <p className="max-w-[90%] px-1 text-xs italic text-fg-muted break-words whitespace-pre-wrap">{live.note.trim()}</p>}
      {live?.text && (
        <div className="max-w-[90%] bg-bg-tertiary border border-border-color rounded-lg px-3 py-1.5 text-xs text-fg-primary break-words whitespace-pre-wrap">{live.text}</div>
      )}
      <div data-activity className="max-w-[90%] w-fit bg-bg-tertiary border border-border-color rounded-lg px-3 py-2 flex items-center gap-2">
        <div className="flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-fg-muted animate-bounce [animation-delay:-0.3s]" />
          <span className="w-1.5 h-1.5 rounded-full bg-fg-muted animate-bounce [animation-delay:-0.15s]" />
          <span className="w-1.5 h-1.5 rounded-full bg-fg-muted animate-bounce" />
        </div>
        <span className="text-xs text-fg-muted break-all">{doing}…{elapsed > 0 ? ` · ${elapsed}s` : ''}</span>
      </div>
    </>
  )
}

/** What a task used. */
function UsageLine({ usage: { tokens, cost, seconds } }: { usage: NonNullable<AgentMessage['usage']> }) {
  const language = useSettingsStore(s => s.language)
  const parts = [`${formatTokens(tokens, language)} tokens`, cost === null || cost === 0 ? '' : formatMoney(cost), `${seconds}s`]
  return <p data-usage className="px-1 text-[10px] text-fg-muted">{parts.filter(Boolean).join(' · ')}</p>
}

/** What has been spent since the app opened and this month. */
function SpendingLine() {
  const t = useT()
  const session = useAgentStore(s => s.session)
  const month   = useSettingsStore(s => s.spending[thisMonth()]) ?? NOTHING
  const limit   = useSettingsStore(s => s.spendingLimit)
  if (month.tokens === 0) return null
  return (
    <button
      data-spending
      onClick={() => useEditorStore.getState().setSettingsOpen(true)}
      title={t('spending.hint')}
      className={`text-[10px] shrink-0 hover:text-fg-primary ${limit > 0 && month.cost >= limit ? 'text-error' : 'text-fg-muted'}`}
    >
      {t('spending.session')} {formatMoney(session.cost)} · {t('spending.month')} {formatMoney(month.cost)}{limit > 0 && ` / ${formatMoney(limit)}`}
    </button>
  )
}

/** `/`-command palette shown while typing a bare command name (before the first space/argument). */
function CommandMenu({ query, onPick }: { query: string; onPick: (cmd: string) => void }) {
  const t = useT()
  const matches = AGENT_COMMANDS.filter(c => c.cmd.startsWith(query))
  if (matches.length === 0) return null

  return (
    <div className="absolute bottom-full left-0 right-0 mb-1 bg-bg-secondary border border-border-color rounded shadow-xl py-1 max-h-48 overflow-y-auto z-30">
      {matches.map(c => (
        <button
          key={c.cmd}
          onClick={() => onPick(c.cmd)}
          className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-xs hover:bg-bg-selection transition-colors text-left"
        >
          <span className="font-mono text-accent-blue shrink-0">{c.cmd}</span>
          <span className="text-fg-muted truncate">{t(c.descKey as TranslationKey)}</span>
        </button>
      ))}
    </div>
  )
}

export default function AgentPanel({ username }: { username: string }) {
  const t = useT()
  const workspacePath = useSettingsStore(s => s.workspacePath)

  const messages   = useAgentStore(s => s.messages)
  const busy       = useAgentStore(s => s.busy)
  const live       = useAgentStore(s => s.live)
  const pendingDiffs = useAgentStore(s => s.pendingDiffs)
  const send       = useAgentStore(s => s.send)
  const interrupt  = useAgentStore(s => s.interrupt)
  const syncWorkspace = useAgentStore(s => s.syncWorkspace)
  const acceptChanges = useAgentStore(s => s.acceptChanges)
  const rejectChanges = useAgentStore(s => s.rejectChanges)

  // While a step runs or waits for permission, that step already says so.
  const lastStep = messages[messages.length - 1]?.step?.status
  const thinking = busy && !pendingDiffs && lastStep !== 'asking' && lastStep !== 'running'

  const [input, setInput] = useState('')
  const [images, setImages] = useState<ChatImage[]>([])
  const [imageError, setImageError] = useState('')
  const [dropping, setDropping] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [historyIndex, setHistoryIndex] = useState<number | null>(null)
  const [draftInput, setDraftInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const showCommands = input.startsWith('/') && !input.includes(' ')
  const sentCount = messages.reduce((n, m) => n + (m.kind === 'user' ? 1 : 0), 0)

  useEffect(() => { void syncWorkspace(workspacePath) }, [workspacePath, syncWorkspace])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages, busy, live])

  function handleSend() {
    const text = input.trim()
    if ((!text && images.length === 0) || busy) return
    setInput('')
    setImages([])
    setImageError('')
    setHistoryIndex(null)
    void send(text, images)
  }

  async function addImages(files: Iterable<File>) {
    const read = await Promise.all([...files].map(readImage))
    const good = read.filter((image): image is ChatImage => image !== null)
    setImageError(good.length < read.length ? t('agent.notAnImage') : '')
    setImages(before => [...before, ...good].slice(0, MAX_IMAGES))
    textareaRef.current?.focus()
  }

  const bringsFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')

  /** Bash/Claude-Code-style recall: ArrowUp at the start of the input steps back through previously sent messages; ArrowDown steps forward and restores the in-progress draft past the newest one. */
  function handleHistoryNav(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false
    const ta = textareaRef.current
    const atStart = !ta || (ta.selectionStart === 0 && ta.selectionEnd === 0)
    const atEnd = !ta || (ta.selectionStart === input.length && ta.selectionEnd === input.length)
    const sent = messages.filter(m => m.kind === 'user').map(m => m.text)

    if (e.key === 'ArrowUp' && atStart && sent.length > 0) {
      e.preventDefault()
      const nextIdx = historyIndex === null ? sent.length - 1 : Math.max(0, historyIndex - 1)
      if (historyIndex === null) setDraftInput(input)
      setHistoryIndex(nextIdx)
      setInput(sent[nextIdx])
      return true
    }
    if (e.key === 'ArrowDown' && atEnd && historyIndex !== null) {
      e.preventDefault()
      const nextIdx = historyIndex + 1
      if (nextIdx >= sent.length) {
        setHistoryIndex(null)
        setInput(draftInput)
      } else {
        setHistoryIndex(nextIdx)
        setInput(sent[nextIdx])
      }
      return true
    }
    return false
  }

  function pickCommand(cmd: string) {
    setInput(cmd + ' ')
    textareaRef.current?.focus()
  }

  return (
    <div
      className={`flex flex-col h-full ${dropping ? 'ring-1 ring-inset ring-accent-blue' : ''}`}
      onDragOver={e => { if (bringsFiles(e)) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) }}
      onDrop={e => { if (bringsFiles(e)) { e.preventDefault(); setDropping(false); void addImages(e.dataTransfer.files) } }}
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-color shrink-0">
        <div className="flex items-center gap-1.5">
          <Bot size={14} className="text-fg-secondary" />
          <span className="text-xs text-fg-secondary uppercase tracking-wider">{t('agent.title')}</span>
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <ModelPicker />
          <AgentPermissions />
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-2 select-none">
            <Bot size={30} strokeWidth={1} className="text-fg-muted" />
            <p className="text-xs text-fg-muted">{t('agent.panelTitle')}</p>
          </div>
        )}

        {messages.map(m => <MessageBubble key={m.id} m={m} />)}

        {thinking && <LiveBubble />}
      </div>

      {/* Input */}
      <div className="p-2 border-t border-border-color shrink-0">
        {imageError && <p className="mb-1 text-[11px] text-error">{imageError}</p>}
        {images.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {images.map((image, i) => (
              <div key={i} data-attached className="relative">
                <img src={imageUrl(image)} alt="" className="h-12 rounded border border-border-color" />
                <button onClick={() => setImages(images.filter((_, n) => n !== i))} title={t('agent.removeImage')} className="absolute -top-1.5 -right-1.5 w-4 h-4 flex items-center justify-center rounded-full bg-bg-secondary border border-border-color text-fg-secondary hover:text-fg-primary">
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="relative flex items-end gap-2">
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => { void addImages([...e.target.files ?? []]); e.target.value = '' }} />
          {showCommands && <CommandMenu query={input} onPick={pickCommand} />}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={e => { setInput(e.target.value); setHistoryIndex(null) }}
            onPaste={e => {
              const files = [...e.clipboardData.files].filter(f => f.type.startsWith('image/'))
              // Copied from a document, the text is what matters.
              if (files.length === 0 || e.clipboardData.types.includes('text/plain')) return
              e.preventDefault()
              void addImages(files)
            }}
            onKeyDown={e => {
              if (e.key === 'Tab' && showCommands) {
                const first = AGENT_COMMANDS.find(c => c.cmd.startsWith(input))
                if (first) { e.preventDefault(); pickCommand(first.cmd) }
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); return }
              handleHistoryNav(e)
            }}
            placeholder={t('agent.clearPlaceholder')}
            rows={2}
            className="flex-1 bg-input-bg border border-border-color rounded px-2 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none resize-none"
          />
          <button onClick={() => fileRef.current?.click()} title={t('agent.attachImage')} className="shrink-0 h-8 flex items-center text-fg-muted hover:text-fg-primary transition-colors">
            <ImagePlus size={15} />
          </button>
          <button
            onClick={busy ? interrupt : handleSend}
            disabled={!busy && !input.trim() && images.length === 0}
            title={busy ? t('agent.stop') : t('agent.send')}
            className="shrink-0 w-8 h-8 flex items-center justify-center rounded bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {busy ? <Square size={12} className="fill-current" /> : <Send size={14} />}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 mt-1 px-0.5">
          <p className="text-[10px] text-fg-muted truncate">{username}</p>
          {historyIndex !== null
            ? <span className="text-[10px] text-accent-blue shrink-0 select-none">history {sentCount - historyIndex}/{sentCount}</span>
            : <SpendingLine />}
        </div>
      </div>

      {pendingDiffs && (
        <ProposedChangesDialog diffs={pendingDiffs} onAccept={acceptChanges} onReject={rejectChanges} />
      )}
    </div>
  )
}
