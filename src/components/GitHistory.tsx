import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { useT } from '@/i18n/useT'
import { openDiff } from '@/utils/openDiff'
import type { GitCommit, GitCommitFile } from '@/types'

const PAGE = 50

function CommitRow({ commit, workspacePath }: { commit: GitCommit; workspacePath: string }) {
  const language = useSettingsStore(s => s.language)
  const [files, setFiles] = useState<GitCommitFile[] | null>(null)
  const [open, setOpen] = useState(false)
  const date = new Date(commit.time * 1000).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })

  async function toggle() {
    setOpen(!open)
    if (!files) setFiles((await window.codegravity.gitCommitFiles(workspacePath, commit.hash)).files)
  }

  return (
    <div>
      <div
        onClick={toggle}
        title={`${commit.hash.slice(0, 8)} · ${commit.author} · ${date}\n\n${commit.subject}`}
        className="flex items-start gap-1.5 px-3 py-1 hover:bg-bg-tertiary cursor-pointer"
      >
        {open ? <ChevronDown size={12} className="mt-0.5 shrink-0 text-fg-muted" /> : <ChevronRight size={12} className="mt-0.5 shrink-0 text-fg-muted" />}
        <div className="min-w-0">
          <p className="text-xs text-fg-primary truncate">{commit.subject}</p>
          <p className="text-[10px] text-fg-muted truncate">{commit.author} · {date}</p>
        </div>
      </div>
      {open && files?.map(f => (
        <div
          key={f.path}
          title={f.path}
          onClick={() => void openDiff(workspacePath, f.path, { from: `${commit.hash}^`, to: commit.hash, label: commit.hash.slice(0, 7) })}
          className="flex items-center gap-2 pl-8 pr-3 py-[3px] hover:bg-bg-tertiary cursor-pointer text-[11px] text-fg-secondary"
        >
          <span className="truncate flex-1">{f.path.split('/').pop()}</span>
          <span className="font-mono text-[10px] text-fg-muted shrink-0">{f.status}</span>
        </div>
      ))}
    </div>
  )
}

/** `version` changes when there may be new commits. */
export default function GitHistory({ workspacePath, version }: { workspacePath: string; version: number }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [commits, setCommits] = useState<GitCommit[]>([])
  const [more, setMore] = useState(false)

  async function load(skip: number) {
    const res = await window.codegravity.gitLog(workspacePath, skip, PAGE)
    if (useSettingsStore.getState().workspacePath !== workspacePath) return
    setCommits(old => skip === 0 ? res.commits : [...old, ...res.commits])
    setMore(res.commits.length === PAGE)
  }

  useEffect(() => { if (open) void load(0) }, [open, version, workspacePath])

  return (
    <div>
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-1 px-3 py-1.5 bg-bg-secondary text-[10px] font-semibold text-fg-secondary hover:text-fg-primary uppercase tracking-wider"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {t('git.history')}
      </button>
      {open && commits.map(c => <CommitRow key={c.hash} commit={c} workspacePath={workspacePath} />)}
      {open && more && (
        <button onClick={() => void load(commits.length)} className="w-full py-1.5 text-[11px] text-accent-blue hover:underline">
          {t('git.loadMore')}
        </button>
      )}
    </div>
  )
}
