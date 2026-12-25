import { useState } from 'react'
import { MoreHorizontal, FilePlus, FolderPlus, RefreshCw, ChevronsDownUp } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { selectFolder, saveConfig } from '@/services/ipc-client'
import { useT } from '@/i18n/useT'
import FileTree from './FileTree'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'

export default function Explorer() {
  const t = useT()
  const workspacePath    = useSettingsStore(s => s.workspacePath)
  const setWorkspacePath = useSettingsStore(s => s.setWorkspacePath)
  const folderName = workspacePath ? workspacePath.split(/[\\/]/).pop() : ''

  const setNewItemMode = useExplorerStore(s => s.setNewItemMode)
  const refresh        = useExplorerStore(s => s.refresh)
  const collapseAll    = useExplorerStore(s => s.collapseAll)

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  async function handleOpenFolder() {
    try {
      const path = await selectFolder()
      if (!path) return
      setWorkspacePath(path)
      await saveConfig(useSettingsStore.getState().toConfig())
    } catch { /* dialog cancelled or unavailable */ }
  }

  const menuItems: ContextMenuEntry[] = [
    { label: t('explorer.openFolder'), onClick: handleOpenFolder }
  ]

  const HeaderBtn = ({ icon: I, title, onClick }: { icon: React.ElementType; title: string; onClick: () => void }) => (
    <button
      onClick={e => { e.stopPropagation(); onClick() }}
      title={title}
      className="text-fg-secondary hover:text-fg-primary p-0.5 rounded hover:bg-bg-tertiary transition-colors"
    >
      <I size={15} strokeWidth={1.6} />
    </button>
  )

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-color shrink-0">
        <span className="text-[10px] font-semibold text-fg-secondary uppercase tracking-widest">
          {t('explorer.title')}
        </span>
        <button
          onClick={e => setMenu({ x: e.clientX, y: e.clientY })}
          title={t('explorer.moreActions')}
          className="text-fg-secondary hover:text-fg-primary transition-colors shrink-0"
        >
          <MoreHorizontal size={14} />
        </button>
      </div>

      {workspacePath ? (
        <>
          {/* Workspace folder row with VS Code-style action buttons */}
          <div className="group flex items-center justify-between px-3 py-1 border-b border-border-color shrink-0">
            <span className="text-[11px] text-fg-primary font-semibold uppercase tracking-wider truncate">
              {folderName}
            </span>
            <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
              <HeaderBtn icon={FilePlus}       title={t('explorer.newFile')}           onClick={() => setNewItemMode('file')} />
              <HeaderBtn icon={FolderPlus}     title={t('explorer.newFolder')}         onClick={() => setNewItemMode('folder')} />
              <HeaderBtn icon={RefreshCw}      title={t('explorer.refresh')}           onClick={() => void refresh()} />
              <HeaderBtn icon={ChevronsDownUp} title={t('explorer.collapseAll')}       onClick={collapseAll} />
            </div>
          </div>
          <FileTree rootPath={workspacePath} />
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center px-4">
          <p className="text-xs text-fg-muted text-center">{t('explorer.noWorkspace')}</p>
        </div>
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}
    </div>
  )
}
