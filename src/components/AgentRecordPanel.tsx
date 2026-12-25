import { useState } from 'react'
import { History, ChevronDown, ChevronRight, Undo2, Check, Eye, Clock } from 'lucide-react'
import { useAgentStore, type AgentRecordEntry } from '@/stores/agentStore'
import { useT } from '@/i18n/useT'
import { DiffRow } from './ProposedChangesDialog'
import LivePreviewModal from './LivePreviewModal'

const HTML_RE = /\.html?$/i

function StatusPill({ status }: { status: AgentRecordEntry['status'] }) {
  const t = useT()
  if (status === 'kept') {
    return (
      <span className="flex items-center gap-1 text-[10px] font-medium text-success shrink-0">
        <Check size={10} /> {t('record.kept')}
      </span>
    )
  }
  if (status === 'undone') {
    return (
      <span className="flex items-center gap-1 text-[10px] font-medium text-fg-faint shrink-0">
        <Undo2 size={10} /> {t('record.undone')}
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1 text-[10px] font-medium text-accent-blue shrink-0">
      <Clock size={10} /> {t('record.pending')}
    </span>
  )
}

function RecordEntryRow({ entry }: { entry: AgentRecordEntry }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [activeFile, setActiveFile] = useState(0)
  const [previewOpen, setPreviewOpen] = useState(false)
  const keepRecordEntry = useAgentStore(s => s.keepRecordEntry)
  const undoRecordEntry = useAgentStore(s => s.undoRecordEntry)

  const totalAdd = entry.diffs.reduce((n, d) => n + d.additions, 0)
  const totalDel = entry.diffs.reduce((n, d) => n + d.deletions, 0)
  const current = entry.diffs[activeFile]
  const time = new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const htmlFiles = entry.diffs.filter(d => HTML_RE.test(d.path))
  const previewPath = HTML_RE.test(current.path) ? current.path : htmlFiles[0]?.path

  return (
    <div className="border-b border-border-color">
      <button
        onClick={() => setExpanded(e => !e)}
        className="w-full flex items-center gap-1.5 px-2.5 py-2 text-left hover:bg-bg-tertiary transition-colors"
      >
        {expanded ? <ChevronDown size={13} className="shrink-0 text-fg-muted" /> : <ChevronRight size={13} className="shrink-0 text-fg-muted" />}
        <span className="flex-1 min-w-0">
          <span className="block text-xs text-fg-primary truncate">
            {entry.diffs.length === 1 ? entry.diffs[0].path.split(/[\\/]/).pop() : `${entry.diffs.length} ${t('proposed.files')}`}
          </span>
          <span className="flex items-center gap-1.5 mt-0.5 whitespace-nowrap overflow-hidden">
            <span className="text-[10px] text-success shrink-0">+{totalAdd}</span>
            <span className="text-[10px] text-error shrink-0">-{totalDel}</span>
            <span className="text-[10px] text-fg-faint shrink-0">{time}</span>
            <StatusPill status={entry.status} />
          </span>
        </span>
      </button>

      {expanded && (
        <div className="pb-2.5">
          {entry.diffs.length > 1 && (
            <div className="flex items-center gap-1 px-2.5 pb-1.5 overflow-x-auto">
              {entry.diffs.map((d, i) => (
                <button
                  key={d.path}
                  onClick={() => setActiveFile(i)}
                  className={`px-2 py-0.5 rounded text-[10px] whitespace-nowrap transition-colors ${
                    i === activeFile ? 'bg-bg-tertiary text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  {d.path.split(/[\\/]/).pop()}
                </button>
              ))}
            </div>
          )}

          <div className="max-h-56 overflow-auto px-1 border-y border-border-color/60">
            {current.lines.map((line, i) => <DiffRow key={i} line={line} />)}
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 pt-2.5">
            {previewPath ? (
              <button
                onClick={() => setPreviewOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium bg-accent-blue/10 text-accent-blue border border-accent-blue/30 hover:bg-accent-blue/20 transition-colors"
              >
                <Eye size={12} /> {t('record.livePreview')}
              </button>
            ) : <span />}

            {entry.status === 'applied' && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void undoRecordEntry(entry.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-input-bg border border-border-color text-fg-primary hover:bg-bg-tertiary transition-colors"
                >
                  <Undo2 size={12} /> {t('record.undo')}
                </button>
                <button
                  onClick={() => void keepRecordEntry(entry.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-success text-white hover:opacity-90 transition-opacity"
                >
                  <Check size={12} /> {t('record.keep')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {previewOpen && previewPath && (
        <LivePreviewModal workspacePath={entry.workspacePath} diffs={entry.diffs} htmlPath={previewPath} onClose={() => setPreviewOpen(false)} />
      )}
    </div>
  )
}

export default function AgentRecordPanel() {
  const t = useT()
  const recordHistory = useAgentStore(s => s.recordHistory)
  const pending = recordHistory.filter(e => e.status === 'applied').length

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border-color shrink-0">
        <History size={13} className="text-fg-secondary" />
        <span className="text-xs text-fg-secondary uppercase tracking-wider">{t('activity.agentRecord')}</span>
        {recordHistory.length > 0 && (
          <span className="ml-auto text-[10px] text-fg-faint">
            {pending > 0 ? `${pending} ${t('record.pending')}` : recordHistory.length}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {recordHistory.length === 0 ? (
          <p className="px-3 py-3 text-xs text-fg-muted">{t('record.empty')}</p>
        ) : (
          recordHistory.map(entry => <RecordEntryRow key={entry.id} entry={entry} />)
        )}
      </div>
    </div>
  )
}
