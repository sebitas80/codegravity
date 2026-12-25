import { useEffect, useState } from 'react'
import {
  GitBranch, RefreshCw, AlertCircle, CheckCircle2, PlusCircle, MinusCircle, HelpCircle,
  Plus, Minus, Undo2, ArrowUp, ArrowDown, Check, FileText, Sparkles, Loader2
} from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { useT } from '@/i18n/useT'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { openDiff } from '@/utils/openDiff'
import { basename } from '@/utils/path'
import { writeCommitMessage } from '@/stores/agentStore'
import { renderMessage } from '@/i18n/message'
import { useEditorStore } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import Dialog from './Dialog'
import ExtensionScm from './ExtensionScm'
import GitHistory from './GitHistory'
import type { GitFileStatus } from '@/types'

const STATUS_META: Record<string, { color: string; icon: React.ElementType }> = {
  M:  { color: '#e2c08d', icon: AlertCircle  },
  A:  { color: '#4ec9b0', icon: PlusCircle   },
  D:  { color: '#f44747', icon: MinusCircle  },
  '?':{ color: '#9d9d9d', icon: HelpCircle   },
  '!':{ color: '#555',    icon: HelpCircle   },
}

function statusKey(s: string) {
  const c = s.trim()[0]
  return STATUS_META[c] ? c : 'M'
}

interface RowAction { icon: React.ElementType; title: string; onClick: () => void }

function FileRow({ f, onOpen, actions }: { f: GitFileStatus; onOpen: () => void; actions: RowAction[] }) {
  const meta = STATUS_META[statusKey(f.status)]
  const Icon = meta.icon
  const name = f.path.split(/[\\/]/).pop() || f.path

  return (
    <div
      title={f.path}
      onClick={onOpen}
      className="flex items-center gap-2 px-3 py-[5px] hover:bg-bg-tertiary cursor-pointer group"
    >
      <Icon size={13} strokeWidth={1.8} style={{ color: meta.color, flexShrink: 0 }} />
      <span className="text-xs text-fg-primary truncate flex-1">{name}</span>
      <div className="items-center gap-1 hidden group-hover:flex shrink-0">
        {actions.map((a, i) => (
          <button
            key={i}
            title={a.title}
            onClick={e => { e.stopPropagation(); a.onClick() }}
            className="text-fg-secondary hover:text-fg-primary p-0.5 rounded hover:bg-bg-secondary"
          >
            <a.icon size={13} />
          </button>
        ))}
      </div>
      <span className="text-[10px] font-mono shrink-0 group-hover:hidden" style={{ color: meta.color }}>{f.status.trim()}</span>
    </div>
  )
}

function Section({ label, count, action, children }: { label: string; count: number; action?: RowAction; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-bg-secondary sticky top-0 group">
        <span className="text-[10px] font-semibold text-fg-secondary uppercase tracking-wider">{label}</span>
        <span className="text-[10px] text-fg-muted">({count})</span>
        {action && (
          <button
            title={action.title}
            onClick={action.onClick}
            className="ml-auto text-fg-secondary hover:text-fg-primary opacity-0 group-hover:opacity-100 transition-opacity"
          >
            <action.icon size={13} />
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

export default function GitPanel() {
  const t = useT()
  const workspacePath = useSettingsStore(s => s.workspacePath)

  const [files,     setFiles]     = useState<GitFileStatus[]>([])
  const [branch,    setBranch]    = useState('')
  const [loading,   setLoading]   = useState(false)
  const [busy,      setBusy]      = useState(false)
  /** The status itself is unavailable (not a repo, git missing…): replaces the file list. */
  const [error,     setError]     = useState('')
  /** The last stage/commit/push/… failed: shown above the list until the next operation. */
  const [opError,   setOpError]   = useState('')
  const [commitMsg, setCommitMsg] = useState('')
  const [writing,   setWriting]   = useState(false)
  const [version,   setVersion]   = useState(0)
  const [discardTarget, setDiscardTarget] = useState<GitFileStatus | null>(null)

  async function load() {
    if (!workspacePath) return
    setLoading(true)
    try {
      const [st, br] = await Promise.all([
        window.codegravity.gitStatus(workspacePath),
        window.codegravity.gitBranch(workspacePath)
      ])
      if (useSettingsStore.getState().workspacePath !== workspacePath) return
      setFiles(st.files)
      setError(st.success ? '' : st.error || t('git.notARepo'))
      if (br.success) setBranch(br.branch)
      setVersion(v => v + 1)
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { setOpError(''); void load() }, [workspacePath])

  const staged   = files.filter(f => f.staged)
  const unstaged = files.filter(f => !f.staged)

  async function op(fn: () => Promise<{ success: boolean; error?: string }>, changesFiles = false) {
    setBusy(true)
    setOpError('')
    const res = await fn()
    if (!res.success) setOpError(res.error || t('git.error'))
    setBusy(false)
    await load()
    if (changesFiles) {
      await useEditorStore.getState().reloadCleanFiles()
      await useExplorerStore.getState().refresh()
    }
  }

  const openInEditor = (f: GitFileStatus) => openFileInEditor(f.absPath, basename(f.absPath))

  /** A new file has nothing to compare with. */
  function showChanges(f: GitFileStatus) {
    if (f.status === '?') return openInEditor(f)
    return openDiff(workspacePath, f.path, f.staged
      ? { from: 'HEAD', to: 'index', label: t('git.staged') }
      : { from: 'index', to: 'disk', absPath: f.absPath, label: t('git.changes') })
  }

  async function writeMessage() {
    setWriting(true)
    setOpError('')
    const res = await writeCommitMessage(workspacePath)
    if (res.success) setCommitMsg(res.content)
    else setOpError(renderMessage(t, res.error || t('git.error')))
    setWriting(false)
  }

  async function doCommit() {
    if (!commitMsg.trim() || !workspacePath) return
    setBusy(true)
    setOpError('')
    // Nothing staged: stage all, then commit.
    const stage = staged.length === 0 && unstaged.length > 0 ? await window.codegravity.gitStage(workspacePath) : { success: true }
    const res = stage.success ? await window.codegravity.gitCommit(workspacePath, commitMsg) : stage
    if (res.success) setCommitMsg('')
    else setOpError(res.error || t('git.commitFailed'))
    setBusy(false)
    await load()
  }

  const openAction = (f: GitFileStatus): RowAction[] =>
    f.status === 'D' ? [] : [{ icon: FileText, title: t('git.openFile'), onClick: () => void openInEditor(f) }]

  const canCommit = commitMsg.trim().length > 0 && files.length > 0 && !busy

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-color shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <GitBranch size={13} className="text-fg-secondary shrink-0" />
          <span className="text-xs text-fg-primary truncate">{branch || t('git.sourceControl')}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 ml-2">
          <button onClick={() => op(() => window.codegravity.gitPull(workspacePath), true)} disabled={busy || !!error}
            title={t('git.pull')} className="text-fg-secondary hover:text-fg-primary disabled:opacity-30 transition-colors">
            <ArrowDown size={13} />
          </button>
          <button onClick={() => op(() => window.codegravity.gitPush(workspacePath))} disabled={busy || !!error}
            title={t('git.push')} className="text-fg-secondary hover:text-fg-primary disabled:opacity-30 transition-colors">
            <ArrowUp size={13} />
          </button>
          <button onClick={load} title={t('git.refresh')}
            className="text-fg-secondary hover:text-fg-primary transition-colors">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Commit box */}
      {!error && (
        <div className="p-2 border-b border-border-color shrink-0 space-y-2">
          <div className="relative">
          <textarea
            value={commitMsg}
            onChange={e => setCommitMsg(e.target.value)}
            onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') doCommit() }}
            placeholder={t('git.commitPlaceholder')}
            rows={2}
            className="w-full bg-input-bg border border-border-color rounded pl-2 pr-7 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none resize-none"
          />
            <button
              onClick={writeMessage}
              disabled={writing || files.length === 0}
              title={t('git.writeMessage')}
              className="absolute right-1.5 top-1.5 text-fg-secondary hover:text-accent-blue disabled:opacity-40 transition-colors"
            >
              {writing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            </button>
          </div>
          <button
            onClick={doCommit}
            disabled={!canCommit}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium bg-accent-blue text-white hover:bg-accent-blue-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Check size={13} /> {t('git.commit')}
          </button>
        </div>
      )}

      {opError && (
        <p className="px-3 py-2 border-b border-border-color shrink-0 max-h-32 overflow-y-auto text-[11px] text-error break-words whitespace-pre-wrap select-text">{opError}</p>
      )}

      <div className="flex-1 overflow-y-auto">
        {error && (
          <div className="flex flex-col items-center justify-center py-8 px-4 gap-2 text-center">
            <AlertCircle size={22} strokeWidth={1} className="text-fg-muted" />
            <p className="text-xs text-fg-muted break-words">{error}</p>
          </div>
        )}

        {!error && !loading && files.length === 0 && (
          <div className="flex flex-col items-center justify-center py-8 gap-2">
            <CheckCircle2 size={22} strokeWidth={1} className="text-success" />
            <p className="text-xs text-fg-muted">{t('git.noChanges')}</p>
          </div>
        )}

        {staged.length > 0 && (
          <Section
            label={t('git.staged')}
            count={staged.length}
            action={{ icon: Minus, title: t('git.unstageAll'), onClick: () => op(() => window.codegravity.gitUnstage(workspacePath)) }}
          >
            {staged.map((f, i) => (
              <FileRow
                key={i}
                f={f}
                onOpen={() => void showChanges(f)}
                actions={[
                  ...openAction(f),
                  { icon: Minus, title: t('git.unstage'), onClick: () => op(() => window.codegravity.gitUnstage(workspacePath, f.path)) }
                ]}
              />
            ))}
          </Section>
        )}

        {unstaged.length > 0 && (
          <Section
            label={t('git.changes')}
            count={unstaged.length}
            action={{ icon: Plus, title: t('git.stageAll'), onClick: () => op(() => window.codegravity.gitStage(workspacePath)) }}
          >
            {unstaged.map((f, i) => (
              <FileRow
                key={i}
                f={f}
                onOpen={() => void showChanges(f)}
                actions={[
                  ...openAction(f),
                  { icon: Undo2, title: t('git.discard'), onClick: () => setDiscardTarget(f) },
                  { icon: Plus,  title: t('git.stage'),   onClick: () => op(() => window.codegravity.gitStage(workspacePath, f.path)) }
                ]}
              />
            ))}
          </Section>
        )}

        {!error && <GitHistory key={workspacePath} workspacePath={workspacePath} version={version} />}
        <ExtensionScm />
      </div>

      {discardTarget && (
        <Dialog
          title={discardTarget.path.split(/[\\/]/).pop() || discardTarget.path}
          message={t('git.discardConfirm')}
          onClose={() => setDiscardTarget(null)}
          buttons={[
            {
              label: t('git.discard'), variant: 'danger',
              onClick: () => { const f = discardTarget; setDiscardTarget(null); op(() => window.codegravity.gitDiscard(workspacePath, f.path), true) }
            },
            { label: t('dialog.cancel'), variant: 'default', onClick: () => setDiscardTarget(null) }
          ]}
        />
      )}
    </div>
  )
}
