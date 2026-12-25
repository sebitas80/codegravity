import { useEffect, useState } from 'react'
import { ArrowDownCircle, GitBranch, Loader2, Radio } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { PROVIDER_ACCENT_COLORS } from '@/ai/providers'
import { useEditorStore } from '@/stores/editorStore'
import { useLiveServerStore } from '@/stores/liveServerStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { percentOf, useInstallStore } from '@/stores/installStore'
import { useUpdateStore } from '@/stores/updateStore'
import { relativeTo } from '@/utils/path'
import type { LLMProvider } from '@/types'
import LanguageStatus from './LanguageStatus'
import { IconText } from './ExtensionViews'
import { runCommand, useHostsStore } from '@/extensions/host'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'

interface StatusBarProps {
  workspacePath: string
  provider: string
  username: string
}

function LiveServerToggle({ workspacePath }: { workspacePath: string }) {
  const t = useT()
  const openFiles = useEditorStore(s => s.openFiles)
  const activeFilePath = useEditorStore(s => s.activePane === 'split' ? s.splitActiveFilePath : s.activeFilePath)
  const running  = useLiveServerStore(s => s.running)
  const starting = useLiveServerStore(s => s.starting)
  const port     = useLiveServerStore(s => s.port)
  const start    = useLiveServerStore(s => s.start)
  const stop     = useLiveServerStore(s => s.stop)

  if (!workspacePath) return null

  function handleClick() {
    if (running) { void stop(); return }
    const active = openFiles.find(f => f.path === activeFilePath)
    const isHtml = active && /\.html?$/i.test(active.name)
    const openPath = isHtml ? relativeTo(workspacePath, active.path) : undefined
    void start(workspacePath, openPath)
  }

  return (
    <button
      onClick={handleClick}
      disabled={starting}
      title={running ? t('statusbar.stopLiveServer') : t('statusbar.goLive')}
      className="flex items-center gap-1 hover:opacity-80 transition-opacity disabled:opacity-50"
    >
      <Radio size={12} className={running ? 'text-success' : ''} />
      <span>{running ? `${t('statusbar.port')} ${port}` : t('statusbar.goLive')}</span>
    </button>
  )
}

function ExtensionItems({ side }: { side: number }) {
  const items = useHostsStore(s => s.statusItems)
  return <>{items.filter(i => i.alignment === side).map(i => (
    <button key={i.key} onClick={() => runCommand(i.host, i.command)} title={i.tooltip} className={`flex items-center gap-1 max-w-[220px] truncate hover:opacity-80 ${i.warning ? 'text-error' : ''}`}>
      <IconText text={i.text} />
    </button>
  ))}</>
}

/** Extensions being installed, seen from any panel. */
function Installing() {
  const t = useT()
  const [task, ...more] = Object.values(useInstallStore(s => s.tasks))
  if (!task) return null
  const percent = percentOf(task)
  return (
    <button onClick={() => useEditorStore.getState().setLeftPanel('extensions')} title={t('activity.extensions')} className="flex items-center gap-1 max-w-[260px] hover:opacity-80">
      <Loader2 size={12} className="shrink-0 animate-spin" /><span className="truncate">{task.name}{more.length > 0 && ` +${more.length}`}</span>{percent !== null && <span>{percent}%</span>}
    </button>
  )
}

export default function StatusBar({ workspacePath, provider, username }: StatusBarProps) {
  const t = useT()
  const color = PROVIDER_ACCENT_COLORS[provider as LLMProvider] ?? '#9d9d9d'

  const newVersion = useUpdateStore(s => s.version)
  const updating   = useUpdateStore(s => s.status === 'downloading' ? s.percent : null)

  const [branch, setBranch] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [switching, setSwitching] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  async function loadBranches() {
    if (!workspacePath) { setBranch(''); setBranches([]); return }
    const res = await window.codegravity.gitListBranches(workspacePath)
    if (res.success) { setBranch(res.current); setBranches(res.branches) }
    else { setBranch(''); setBranches([]) }
  }

  // Branches can also change outside the app (or in its terminal): look again on returning to the window.
  useEffect(() => {
    void loadBranches()
    window.addEventListener('focus', loadBranches)
    return () => window.removeEventListener('focus', loadBranches)
  }, [workspacePath])

  async function handleCheckout(name: string) {
    if (name === branch || !workspacePath) return
    setSwitching(true)
    const res = await window.codegravity.gitCheckout(workspacePath, name)
    setSwitching(false)
    if (!res.success) { useExplorerStore.getState().setOpError(res.error || name); return }
    await loadBranches()
    await useEditorStore.getState().reloadCleanFiles()
    await useExplorerStore.getState().refresh()
  }

  const menuItems: ContextMenuEntry[] = branches.map(b => ({
    label: b,
    checked: b === branch,
    onClick: () => handleCheckout(b)
  }))

  return (
    <div className="flex items-center justify-between h-6 px-3 bg-statusbar-bg text-statusbar-fg text-xs shrink-0 select-none">
      <div className="flex items-center gap-4">
        <span className="font-mono opacity-90">
          {workspacePath ? `⬡ ${workspacePath.split(/[\\/]/).pop()}` : `⬡ ${t('status.noWorkspace')}`}
        </span>
        {branch && (
          <button
            onClick={e => branches.length > 0 && setMenu({ x: e.clientX, y: e.clientY })}
            disabled={switching}
            title={t('statusbar.switchBranch')}
            className="flex items-center gap-1 hover:opacity-80 transition-opacity disabled:opacity-50"
          >
            <GitBranch size={12} />
            <span>{branch}</span>
          </button>
        )}
        <LiveServerToggle workspacePath={workspacePath} />
        <ExtensionItems side={1} />
      </div>
      <div className="flex items-center gap-4">
        {newVersion && (
          <button
            onClick={() => useUpdateStore.getState().openDialog()}
            className="flex items-center gap-1 text-success font-medium hover:opacity-80 transition-opacity"
          >
            <ArrowDownCircle size={12} />
            <span>{updating === null ? `${t('update.available')} ${newVersion}` : `${t('update.downloading')} ${updating}%`}</span>
          </button>
        )}
        <Installing />
        <ExtensionItems side={2} />
        <LanguageStatus />
        <span style={{ color: color }} className="font-medium">
          ● {provider.toUpperCase()}
        </span>
        <span className="opacity-80">{username}</span>
        <span className="opacity-60 font-mono">CodeGravity v{__APP_VERSION__}</span>
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}
    </div>
  )
}
