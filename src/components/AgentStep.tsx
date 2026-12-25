import { useState } from 'react'
import { ChevronDown, ChevronRight, FileText, FolderOpen, Loader2, Search, ShieldQuestion, SquareTerminal, X, Check } from 'lucide-react'
import { useAgentStore, type AgentMessage } from '@/stores/agentStore'
import type { ActionType } from '@/ai/agentActions'
import { useT } from '@/i18n/useT'

const ICONS: Record<ActionType, React.ElementType> = { read: FileText, list: FolderOpen, search: Search, run: SquareTerminal }

/** One thing the agent did (or asks to do): a line that opens to show its result. */
export default function AgentStep({ m }: { m: AgentMessage }) {
  const t = useT()
  const answerStep = useAgentStore(s => s.answerStep)
  const [open, setOpen] = useState(false)
  const { type, status, output } = m.step!
  const Icon = ICONS[type]
  const asking = status === 'asking'

  return (
    <div className={`max-w-[95%] rounded-lg border text-xs ${asking ? 'border-accent-blue bg-accent-blue/10' : 'border-border-color bg-bg-tertiary'}`}>
      {asking && (
        <p className="flex items-center gap-1.5 px-3 pt-2 text-fg-secondary">
          <ShieldQuestion size={13} className="text-accent-blue shrink-0" /> {t(`agent.ask.${type === 'run' ? 'run' : 'read'}`)}
        </p>
      )}
      <button
        onClick={() => setOpen(!open)}
        disabled={!output}
        className="w-full flex items-start gap-2 px-3 py-1.5 text-left"
      >
        <Icon size={13} className="mt-0.5 text-fg-muted shrink-0" />
        {/* What is about to run must be readable in full before allowing it. */}
        <code className={`flex-1 min-w-0 text-fg-primary ${asking || open ? 'break-all whitespace-pre-wrap' : 'truncate'}`}>{m.text}</code>
        {status === 'running' && <Loader2 size={13} className="mt-0.5 animate-spin text-accent-blue shrink-0" />}
        {status === 'failed' && <X size={13} className="mt-0.5 text-error shrink-0" />}
        {status === 'refused' && <span className="text-fg-muted shrink-0">{t('agent.notAllowed')}</span>}
        {output && (open ? <ChevronDown size={13} className="mt-0.5 text-fg-muted shrink-0" /> : <ChevronRight size={13} className="mt-0.5 text-fg-muted shrink-0" />)}
      </button>
      {open && output && (
        <pre className="px-3 py-2 border-t border-border-color max-h-60 overflow-auto text-[11px] text-fg-secondary whitespace-pre-wrap break-all select-text">{output}</pre>
      )}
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
