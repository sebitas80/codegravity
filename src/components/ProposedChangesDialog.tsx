import { useState } from 'react'
import { GitPullRequestArrow, X, Check } from 'lucide-react'
import type { FileDiff } from '@/utils/diffFile'
import { useT } from '@/i18n/useT'

interface ProposedChangesDialogProps {
  diffs: FileDiff[]
  onAccept: () => void
  onReject: () => void
}

export function DiffRow({ line }: { line: FileDiff['lines'][number] }) {
  const sign = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '
  const signColor = line.type === 'add' ? 'text-success' : line.type === 'remove' ? 'text-error' : 'text-fg-faint'
  // Underline instead of a full-row background wash — a discreet colored line under the
  // changed text rather than tinting the whole row.
  const underline =
    line.type === 'add' ? 'underline decoration-success decoration-2 underline-offset-4' :
    line.type === 'remove' ? 'underline decoration-error decoration-2 underline-offset-4' : ''

  return (
    <div className="flex font-mono text-[12px] leading-5">
      <span className="w-9 shrink-0 text-right pr-2 text-fg-faint select-none">{line.oldLineNo ?? ''}</span>
      <span className="w-9 shrink-0 text-right pr-2 text-fg-faint select-none">{line.newLineNo ?? ''}</span>
      <span className={`w-4 shrink-0 text-center select-none ${signColor}`}>{sign}</span>
      <span className={`whitespace-pre-wrap break-all pr-3 text-fg-primary ${underline}`}>{line.text}</span>
    </div>
  )
}

export default function ProposedChangesDialog({ diffs, onAccept, onReject }: ProposedChangesDialogProps) {
  const t = useT()
  const [active, setActive] = useState(0)
  const current = diffs[active]
  const totalAdd = diffs.reduce((n, d) => n + d.additions, 0)
  const totalDel = diffs.reduce((n, d) => n + d.deletions, 0)

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60">
      <div className="w-[820px] max-w-[92vw] h-[80vh] flex flex-col bg-bg-secondary border border-border-color rounded-lg shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-color shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <GitPullRequestArrow size={16} className="text-accent-blue shrink-0" />
            <span className="text-sm font-medium text-fg-primary truncate">
              {t('proposed.title')}{diffs.length === 1 ? `: ${diffs[0].path}` : `: ${diffs.length} ${t('proposed.files')}`}
            </span>
            <span className="text-xs text-success shrink-0">+{totalAdd}</span>
            <span className="text-xs text-error shrink-0">-{totalDel}</span>
          </div>
          <button onClick={onReject} className="text-fg-secondary hover:text-fg-primary transition-colors shrink-0">
            <X size={17} />
          </button>
        </div>

        {/* File tabs, only when there's more than one file */}
        {diffs.length > 1 && (
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border-color shrink-0 overflow-x-auto">
            {diffs.map((d, i) => (
              <button
                key={d.path}
                onClick={() => setActive(i)}
                className={`px-2.5 py-1 rounded text-[11px] whitespace-nowrap transition-colors ${
                  i === active ? 'bg-bg-tertiary text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
                }`}
              >
                {d.path.split(/[\\/]/).pop()}
                <span className="text-success ml-1">+{d.additions}</span>{' '}
                <span className="text-error">-{d.deletions}</span>
              </button>
            ))}
          </div>
        )}

        {/* Diff body */}
        <div className="flex-1 overflow-auto py-2">
          {current.lines.map((line, i) => <DiffRow key={i} line={line} />)}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border-color shrink-0">
          <button
            onClick={onReject}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-medium bg-input-bg border border-border-color text-fg-primary hover:bg-bg-tertiary transition-colors"
          >
            <X size={13} /> {t('proposed.reject')}
          </button>
          <button
            onClick={onAccept}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-medium bg-success text-white hover:opacity-90 transition-opacity"
          >
            <Check size={13} /> {t('proposed.accept')}
          </button>
        </div>
      </div>
    </div>
  )
}
