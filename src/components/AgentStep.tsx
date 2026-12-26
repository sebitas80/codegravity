import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Check, FilePen, FilePlus, FileText, FolderOpen, Loader2, Plug, Search, ShieldQuestion, SquareTerminal, TextSearch, X } from 'lucide-react'
import { useAgentStore, type AgentMessage } from '@/stores/agentStore'
import { isOwnTool } from '@/ai/tools'
import type { FileDiff } from '@/utils/diffFile'
import { useT } from '@/i18n/useT'
import type { TranslationKey } from '@/i18n/translations'
import { DiffRow } from './ProposedChangesDialog'

const ICONS: Record<string, React.ElementType> = {
  read_file: FileText, list_folder: FolderOpen, search_text: Search, find_code: TextSearch, edit_file: FilePen, write_file: FilePlus, run_command: SquareTerminal
}
/** Lines kept around each change when showing it. */
const CONTEXT = 2

/** "Reading", "Read"… The tools of MCP servers share one. */
export function verbKey(tool: string, over: boolean): TranslationKey {
  return `agent.${over ? 'did' : 'doing'}.${isOwnTool(tool) ? tool : 'mcp'}` as TranslationKey
}

/** Seconds since a moment, counting while `on`. */
export function useSeconds(since: number | undefined, on: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [since, on])
  return on && since ? Math.max(0, Math.round((now - since) / 1000)) : 0
}

function Changes({ diff }: { diff: FileDiff }) {
  const near = diff.lines.map((_, i) => diff.lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(l => l.type !== 'context'))
  return (
    <div className="py-1.5 border-t border-border-color max-h-72 overflow-auto select-text">
      {diff.lines.map((line, i) => near[i]
        ? <DiffRow key={i} line={line} />
        : near[i - 1] && <p key={i} className="px-3 text-fg-faint select-none">⋯</p>)}
    </div>
  )
}

/** One thing the agent did (or asks to do): a line that opens to show its result. */
export default function AgentStep({ m }: { m: AgentMessage }) {
  const t = useT()
  const answerStep = useAgentStore(s => s.answerStep)
  const [open, setOpen] = useState(false)
  const { tool, status, output, since, diff } = m.step!
  const Icon = ICONS[tool] ?? Plug
  const asking = status === 'asking'
  const running = status === 'running'
  const elapsed = useSeconds(since, running)
  const seconds = running ? elapsed : m.step!.seconds ?? 0
  const details = diff || output

  return (
    <div data-step={tool} data-status={status} className={`max-w-[95%] rounded-lg border text-xs ${asking ? 'border-accent-blue bg-accent-blue/10' : 'border-border-color bg-bg-tertiary'}`}>
      {asking && (
        <p className="flex items-center gap-1.5 px-3 pt-2 text-fg-secondary">
          <ShieldQuestion size={13} className="text-accent-blue shrink-0" /> {t(tool === 'run_command' ? 'agent.ask.run' : isOwnTool(tool) ? 'agent.ask.read' : 'agent.ask.mcp')}
        </p>
      )}
      <button
        onClick={() => setOpen(!open)}
        disabled={!details || running}
        className="w-full flex items-start gap-2 px-3 py-1.5 text-left"
      >
        <Icon size={13} className="mt-0.5 text-fg-muted shrink-0" />
        {!asking && <span className="text-fg-secondary shrink-0">{t(verbKey(tool, !running))}</span>}
        {/* What is about to run must be readable in full before allowing it. */}
        <code className={`flex-1 min-w-0 text-fg-primary ${asking || open ? 'break-all whitespace-pre-wrap max-h-60 overflow-y-auto' : 'truncate'}`}>{m.text}</code>
        {diff && <span className="shrink-0"><span className="text-success">+{diff.additions}</span> <span className="text-error">-{diff.deletions}</span></span>}
        {seconds > 0 && !asking && <span className="text-fg-muted shrink-0">{seconds}s</span>}
        {running && <Loader2 size={13} className="mt-0.5 animate-spin text-accent-blue shrink-0" />}
        {status === 'failed' && <X size={13} className="mt-0.5 text-error shrink-0" />}
        {status === 'refused' && <span className="text-fg-muted shrink-0">{t('agent.notAllowed')}</span>}
        {details && !running && (open ? <ChevronDown size={13} className="mt-0.5 text-fg-muted shrink-0" /> : <ChevronRight size={13} className="mt-0.5 text-fg-muted shrink-0" />)}
      </button>
      {running && output && (
        <pre data-live className="px-3 py-1.5 border-t border-border-color text-[11px] text-fg-muted whitespace-pre-wrap break-all">{output.split('\n').slice(-6).join('\n')}</pre>
      )}
      {open && !running && (diff ? <Changes diff={diff} /> : output && (
        <pre className="px-3 py-2 border-t border-border-color max-h-60 overflow-auto text-[11px] text-fg-secondary whitespace-pre-wrap break-all select-text">{output}</pre>
      ))}
      {asking && (
        <div className="flex justify-end gap-2 px-3 pb-2">
          <button onClick={() => answerStep(false)} className="px-2.5 py-1 rounded border border-border-color bg-input-bg text-fg-primary hover:bg-bg-tertiary transition-colors">
            {t('agent.deny')}
          </button>
          <button onClick={() => answerStep(true)} className="flex items-center gap-1 px-2.5 py-1 rounded bg-accent-blue text-white hover:bg-accent-blue-hover transition-colors">
            <Check size={12} /> {t('agent.allow')}
          </button>
        </div>
      )}
    </div>
  )
}
