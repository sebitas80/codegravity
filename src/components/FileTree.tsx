import { useEffect, useState } from 'react'
import { Icon } from '@iconify/react'
import { ChevronRight, Loader2, RefreshCw } from 'lucide-react'
import type { FileEntry } from '@/types'
import { useEditorStore } from '@/stores/editorStore'
import { useExplorerStore, CANNOT_READ } from '@/stores/explorerStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useLiveServerStore } from '@/stores/liveServerStore'
import { getFileIconName, getFolderIconName } from '@/utils/fileIcon'
import { openFileInEditor } from '@/utils/openFileInEditor'
import { joinPath, basename, dirname, relativeTo } from '@/utils/path'
import { useT } from '@/i18n/useT'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'
import InputDialog from './InputDialog'
import Dialog from './Dialog'

const DRAG_MIME = 'application/x-codegravity-path'

function suggestDuplicateName(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return `${name} copy`
  return `${name.slice(0, dot)} copy${name.slice(dot)}`
}

function TreeNode({ entry, depth, ancestorHidden = false }: { entry: FileEntry; depth: number; ancestorHidden?: boolean }) {
  const t = useT()
  const expanded    = useExplorerStore(s => !!s.expanded[entry.path])
  const children    = useExplorerStore(s => s.childrenCache[entry.path])
  const loadingNode = useExplorerStore(s => !!s.loadingPaths[entry.path])
  const toggle      = useExplorerStore(s => s.toggle)
  const moveEntry   = useExplorerStore(s => s.moveEntry)
  const deleteEntry = useExplorerStore(s => s.deleteEntry)
  const duplicateEntry = useExplorerStore(s => s.duplicateEntry)
  const hidePath    = useExplorerStore(s => s.hidePath)
  const unhidePath  = useExplorerStore(s => s.unhidePath)
  const hiddenPaths = useExplorerStore(s => s.hiddenPaths)
  const startLiveServer = useLiveServerStore(s => s.start)

  const activeFilePath = useEditorStore(s => s.activeFilePath)
  const splitActiveFilePath = useEditorStore(s => s.splitActiveFilePath)
  const isActive       = !entry.isDirectory && (entry.path === activeFilePath || entry.path === splitActiveFilePath)
  // Own hidden flag drives the Hide/Unhide menu action; a folder marked hidden dims its
  // whole subtree (via `ancestorHidden`) without needing to enumerate every descendant path.
  const ownHidden = hiddenPaths.includes(entry.path)
  const isHidden  = ownHidden || ancestorHidden

  const [dragOver, setDragOver] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [duplicating, setDuplicating] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const iconName = entry.isDirectory ? getFolderIconName(expanded) : getFileIconName(entry.name)
  const isHtml = !entry.isDirectory && /\.html?$/i.test(entry.name)

  async function handleClick() {
    if (entry.isDirectory) { await toggle(entry.path); return }
    await openFileInEditor(entry.path, entry.name)
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY })
  }

  function openWithLiveServer() {
    const workspacePath = useSettingsStore.getState().workspacePath
    void startLiveServer(workspacePath, relativeTo(workspacePath, entry.path))
  }

  async function handleRenameSubmit(newName: string) {
    setRenaming(false)
    if (newName === entry.name) return
    await moveEntry(entry.path, joinPath(dirname(entry.path), newName))
  }

  async function handleDuplicateSubmit(newName: string) {
    setDuplicating(false)
    await duplicateEntry(entry.path, newName)
  }

  async function handleDeleteConfirm() {
    setDeleting(false)
    await deleteEntry(entry.path)
  }

  const menuItems: ContextMenuEntry[] = [
    ...(isHtml ? [{ label: t('statusbar.openWithLiveServer'), onClick: openWithLiveServer }, { separator: true as const }] : []),
    { label: t('explorer.rename'), onClick: () => setRenaming(true) },
    { label: t('explorer.duplicate'), onClick: () => setDuplicating(true) },
    { label: ownHidden ? t('explorer.unhide') : t('explorer.hide'), onClick: () => ownHidden ? unhidePath(entry.path) : hidePath(entry.path) },
    { separator: true },
    { label: t('explorer.delete'), onClick: () => setDeleting(true) }
  ]

  function handleDragStart(e: React.DragEvent) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(DRAG_MIME, entry.path)
  }

  function handleDragOver(e: React.DragEvent) {
    if (!entry.isDirectory || !e.dataTransfer.types.includes(DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOver(true)
  }

  function handleDrop(e: React.DragEvent) {
    if (!entry.isDirectory) return
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const from = e.dataTransfer.getData(DRAG_MIME)
    if (!from || from === entry.path) return
    void moveEntry(from, joinPath(entry.path, basename(from)))
  }

  return (
    <>
      <div
        draggable
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        style={{ paddingLeft: `${depth * 12 + 6}px` }}
        className={`flex items-center gap-1.5 py-[3px] pr-3 cursor-pointer select-none text-[13px] leading-5 ${
          dragOver ? 'bg-accent-blue/20 outline outline-1 outline-accent-blue -outline-offset-1' :
          isActive ? 'bg-bg-selection text-fg-primary' : isHidden ? 'hover:bg-bg-tertiary' : 'text-fg-primary hover:bg-bg-tertiary'
        }`}
      >
        <span className="w-3 shrink-0 flex items-center justify-center">
          {entry.isDirectory && (
            loadingNode
              ? <Loader2 size={10} className="animate-spin text-fg-muted" />
              : <ChevronRight size={11} className={`text-fg-secondary transition-transform duration-100 ${expanded ? 'rotate-90' : ''}`} />
          )}
        </span>
        <Icon icon={iconName} width={16} height={16} className={`shrink-0 ${isHidden ? 'grayscale opacity-50' : ''}`} />
        <span className={`truncate ${isHidden ? 'text-fg-faint' : ''}`}>{entry.name}</span>
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menuItems} />}

      {renaming && (
        <InputDialog
          title={t('explorer.rename')}
          initialValue={entry.name}
          confirmLabel={t('explorer.rename')}
          cancelLabel={t('dialog.cancel')}
          onSubmit={handleRenameSubmit}
          onClose={() => setRenaming(false)}
        />
      )}

      {duplicating && (
        <InputDialog
          title={t('explorer.duplicate')}
          initialValue={suggestDuplicateName(entry.name)}
          confirmLabel={t('explorer.duplicate')}
          cancelLabel={t('dialog.cancel')}
          onSubmit={handleDuplicateSubmit}
          onClose={() => setDuplicating(false)}
        />
      )}

      {deleting && (
        <Dialog
          title={`${t('explorer.delete')} "${entry.name}"?`}
          message={t('explorer.deleteConfirmMessage')}
          onClose={() => setDeleting(false)}
          buttons={[
            { label: t('dialog.cancel'), onClick: () => setDeleting(false) },
            { label: t('explorer.delete'), variant: 'danger', onClick: () => void handleDeleteConfirm() }
          ]}
        />
      )}

      {entry.isDirectory && expanded && (children ?? [])
        .map(child => <TreeNode key={child.path} entry={child} depth={depth + 1} ancestorHidden={isHidden} />)}
    </>
  )
}

export default function FileTree({ rootPath }: { rootPath: string }) {
  const t = useT()
  const init    = useExplorerStore(s => s.init)
  const entries = useExplorerStore(s => s.entries)
  const loading = useExplorerStore(s => s.loading)
  const error   = useExplorerStore(s => s.error)
  const moveEntry = useExplorerStore(s => s.moveEntry)

  const [rootDragOver, setRootDragOver] = useState(false)

  useEffect(() => { void init(rootPath) }, [rootPath, init])

  // Ctrl+Z undoes the last drag-and-drop move, as long as focus isn't in Monaco or a text
  // input (where Ctrl+Z should do normal text-undo instead). Scoped to this component so it's
  // only active while the Explorer panel is actually visible.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || (e.key !== 'z' && e.key !== 'Z')) return
      if ((e.target as HTMLElement | null)?.closest?.('.monaco-editor, input, textarea')) return
      e.preventDefault()
      void useExplorerStore.getState().undoLastMove()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function handleRootDragOver(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setRootDragOver(true)
  }

  function handleRootDrop(e: React.DragEvent) {
    e.preventDefault()
    setRootDragOver(false)
    const from = e.dataTransfer.getData(DRAG_MIME)
    if (!from) return
    void moveEntry(from, joinPath(rootPath, basename(from)))
  }

  if (!rootPath) return (
    <div className="flex-1 flex items-center justify-center px-4">
      <p className="text-xs text-fg-muted text-center">{t('explorer.noWorkspace')}</p>
    </div>
  )

  if (loading) return (
    <div className="flex-1 flex items-center justify-center">
      <Loader2 size={18} className="animate-spin text-fg-muted" />
    </div>
  )

  if (error) return (
    <div className="flex-1 flex flex-col items-center justify-center px-4 gap-2 text-center">
      <p className="text-xs text-error">{t('explorer.cannotReadDir')}</p>
      {error !== CANNOT_READ && <p className="text-[10px] text-fg-muted break-all">{error}</p>}
      <button
        onClick={() => init(rootPath)}
        className="flex items-center gap-1 text-[10px] text-fg-secondary hover:text-fg-primary transition-colors"
      >
        <RefreshCw size={10} /> {t('fileTree.retry')}
      </button>
    </div>
  )

  return (
    <div
      onDragOver={handleRootDragOver}
      onDragLeave={() => setRootDragOver(false)}
      onDrop={handleRootDrop}
      className={`flex-1 overflow-y-auto py-1 ${rootDragOver ? 'bg-accent-blue/5' : ''}`}
    >
      {entries.map(entry => <TreeNode key={entry.path} entry={entry} depth={0} />)}
    </div>
  )
}
