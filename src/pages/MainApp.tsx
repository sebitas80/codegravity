import { useSettingsStore } from '@/stores/settingsStore'
import { useEditorStore } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { getFileKind } from '@/utils/fileKind'
import { basename, joinPath } from '@/utils/path'
import { useT } from '@/i18n/useT'
import ActivityBar from '@/components/ActivityBar'
import Explorer from '@/components/Explorer'
import SearchPanel from '@/components/SearchPanel'
import AgentRecordPanel from '@/components/AgentRecordPanel'
import GitPanel from '@/components/GitPanel'
import ExtensionsPanel from '@/components/ExtensionsPanel'
import Editor from '@/components/Editor'
import Terminal from '@/components/Terminal'
import StatusBar from '@/components/StatusBar'
import AgentPanel from '@/components/AgentPanel'
import SettingsPanel from '@/components/SettingsPanel'
import DocsPanel from '@/components/DocsPanel'
import ShortcutsPanel from '@/components/ShortcutsPanel'
import ResizeHandle from '@/components/ResizeHandle'
import MenuBar from '@/components/MenuBar'
import InputDialog from '@/components/InputDialog'

function LeftSidebar({ panel }: { panel: string }) {
  switch (panel) {
    case 'explorer':   return <Explorer />
    case 'search':     return <SearchPanel />
    case 'agentRecord': return <AgentRecordPanel />
    case 'git':        return <GitPanel />
    case 'extensions': return <ExtensionsPanel />
    default:           return null
  }
}

/**
 * Editor + Terminal live in a single grid container whose track template
 * changes with terminalPosition/visibility. Terminal never leaves this
 * container, so it's never unmounted (and never loses its PTY session /
 * scrollback) when the user moves or hides it.
 */
function CenterArea() {
  const terminalVisible = useEditorStore(s => s.terminalVisible)
  const terminalPos     = useEditorStore(s => s.terminalPosition)
  const terminalHeight  = useEditorStore(s => s.terminalHeight)
  const terminalWidth   = useEditorStore(s => s.terminalWidth)
  const resizeTerminal  = useEditorStore(s => s.resizeTerminal)

  let gridStyle: React.CSSProperties
  let handleDirection: 'horizontal' | 'vertical'

  if (terminalPos === 'bottom') {
    handleDirection = 'vertical'
    gridStyle = {
      gridTemplateAreas: `"editor" "handle" "terminal"`,
      gridTemplateRows: terminalVisible ? `1fr 4px ${terminalHeight}px` : '1fr 0px 0px',
      gridTemplateColumns: '1fr'
    }
  } else if (terminalPos === 'left') {
    handleDirection = 'horizontal'
    gridStyle = {
      gridTemplateAreas: `"terminal handle editor"`,
      gridTemplateColumns: terminalVisible ? `${terminalWidth}px 4px 1fr` : '0px 0px 1fr',
      gridTemplateRows: '1fr'
    }
  } else {
    handleDirection = 'horizontal'
    gridStyle = {
      gridTemplateAreas: `"editor handle terminal"`,
      gridTemplateColumns: terminalVisible ? `1fr 4px ${terminalWidth}px` : '1fr 0px 0px',
      gridTemplateRows: '1fr'
    }
  }

  return (
    <div className="grid flex-1 min-w-0 min-h-0 overflow-hidden" style={gridStyle}>
      <div style={{ gridArea: 'editor' }} className="min-w-0 min-h-0 overflow-hidden">
        <Editor />
      </div>
      <div style={{ gridArea: 'handle', visibility: terminalVisible ? 'visible' : 'hidden' }}>
        <ResizeHandle direction={handleDirection} onResize={resizeTerminal} />
      </div>
      <div
        style={{ gridArea: 'terminal' }}
        className="min-w-0 min-h-0 overflow-hidden"
        hidden={!terminalVisible}
      >
        <Terminal />
      </div>
    </div>
  )
}

export default function MainApp() {
  const t = useT()
  const username      = useSettingsStore(s => s.username)
  const workspacePath = useSettingsStore(s => s.workspacePath)
  const provider      = useSettingsStore(s => s.provider)

  const leftPanel        = useEditorStore(s => s.leftPanel)
  const agentPanelOpen   = useEditorStore(s => s.agentPanelOpen)
  const settingsOpen     = useEditorStore(s => s.settingsOpen)
  const setSettingsOpen  = useEditorStore(s => s.setSettingsOpen)
  const docsOpen         = useEditorStore(s => s.docsOpen)
  const setDocsOpen      = useEditorStore(s => s.setDocsOpen)
  const shortcutsOpen    = useEditorStore(s => s.shortcutsOpen)
  const setShortcutsOpen = useEditorStore(s => s.setShortcutsOpen)
  const openFile         = useEditorStore(s => s.openFile)
  const sidebarWidth     = useEditorStore(s => s.sidebarWidth)
  const agentPanelWidth  = useEditorStore(s => s.agentPanelWidth)
  const resizeSidebar    = useEditorStore(s => s.resizeSidebar)
  const resizeAgentPanel = useEditorStore(s => s.resizeAgentPanel)

  const newItemMode    = useExplorerStore(s => s.newItemMode)
  const setNewItemMode = useExplorerStore(s => s.setNewItemMode)

  async function handleNewItem(name: string) {
    const root = useExplorerStore.getState().rootPath
    const mode = newItemMode
    setNewItemMode(null)
    if (!root || !mode) return
    const p = joinPath(root, name)
    const res = mode === 'file' ? await window.codegravity.fsCreateFile(p) : await window.codegravity.fsCreateDir(p)
    await useExplorerStore.getState().refresh()
    if (!res.success) { useExplorerStore.getState().setOpError(res.error || name); return }
    const { kind } = getFileKind(name)
    if (mode === 'file' && kind === 'text') openFile({ path: p, name: basename(p), content: '', isDirty: false, kind })
  }

  return (
    <div className="flex flex-col h-full bg-bg-primary text-fg-primary overflow-hidden">

      {/* Titlebar with menu bar */}
      <div className="drag-region flex items-center h-8 bg-bg-secondary border-b border-border-color shrink-0 text-xs text-fg-secondary">
        <div className="no-drag flex items-center gap-1.5 pl-3 pr-1 h-full">
          <img src={`${import.meta.env.BASE_URL}icon.png`} alt="" className="w-5 h-5 rounded-sm shrink-0" />
          <MenuBar />
        </div>
        <span className="font-mono truncate px-2 text-fg-muted">
          CodeGravity — {workspacePath || t('status.noWorkspace')}
        </span>
        <div className="flex-1" />
        <div className="no-drag flex gap-2 pr-4">
          <button onClick={() => window.codegravity?.minimizeWindow()} className="w-3 h-3 rounded-full bg-[#ffbd44] hover:bg-yellow-300 transition-colors" />
          <button onClick={() => window.codegravity?.maximizeWindow()} className="w-3 h-3 rounded-full bg-[#00ca4e] hover:bg-green-400 transition-colors" />
          <button onClick={() => window.codegravity?.closeWindow()}    className="w-3 h-3 rounded-full bg-[#ff605c] hover:bg-red-400 transition-colors" />
        </div>
      </div>

      {/* All panels as siblings in one flex row */}
      <div className="flex flex-1 overflow-hidden">

        <ActivityBar />

        {/* LEFT sidebar: Explorer / Search / Git / Extensions */}
        {leftPanel && (
          <>
            <div
              style={{ width: sidebarWidth }}
              className="shrink-0 bg-bg-secondary overflow-hidden flex flex-col"
            >
              <LeftSidebar panel={leftPanel} />
            </div>
            <ResizeHandle direction="horizontal" onResize={resizeSidebar} />
          </>
        )}

        <CenterArea />

        {/* RIGHT: Agent panel */}
        {agentPanelOpen && (
          <>
            <ResizeHandle direction="horizontal" onResize={resizeAgentPanel} />
            <div
              style={{ width: agentPanelWidth }}
              className="shrink-0 bg-bg-secondary overflow-hidden flex flex-col"
            >
              <AgentPanel username={username} />
            </div>
          </>
        )}

      </div>

      <StatusBar workspacePath={workspacePath} provider={provider} username={username} />

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      {docsOpen && <DocsPanel onClose={() => setDocsOpen(false)} />}
      {shortcutsOpen && <ShortcutsPanel onClose={() => setShortcutsOpen(false)} />}

      {newItemMode && (
        <InputDialog
          title={newItemMode === 'file' ? t('menu.newFile') : t('menu.newFolder')}
          placeholder={newItemMode === 'file' ? 'index.ts' : ''}
          confirmLabel={t('dialog.ok')}
          cancelLabel={t('dialog.cancel')}
          onSubmit={handleNewItem}
          onClose={() => setNewItemMode(null)}
        />
      )}
    </div>
  )
}
