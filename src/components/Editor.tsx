import { useState, useEffect, Suspense, lazy } from 'react'
import { X, MoreHorizontal, SplitSquareHorizontal } from 'lucide-react'
import { useEditorStore, type OpenFile, type EditorPane as PaneId } from '@/stores/editorStore'
import { useSettingsStore } from '@/stores/settingsStore'
import FileIcon from './FileIcon'
import { useT } from '@/i18n/useT'
import { loadMonacoPane } from '@/lib/loadMonaco'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'
import ResizeHandle from './ResizeHandle'
import { CommandButton, WebviewTab } from './ExtensionViews'
import { menuItems as entriesOf, menuOf } from '@/extensions/contributions'
import { runAnywhere } from '@/extensions/host'
import { enabledExtensions } from '@/extensions/languageIds'
import { useContextStore } from '@/extensions/when'
import { useExtensionsStore } from '@/stores/extensionsStore'

// Each of these pulls in a heavy parser (pdfjs-dist, xlsx, the Office renderers) that's only
// ever needed when a file of that exact kind is opened — lazy so the main bundle
// (loaded on every launch) doesn't pay for parsers most sessions never touch.
// The code editor itself is by far the heaviest: it's fetched right after the window appears.
const MonacoPane  = lazy(loadMonacoPane)
// Waits for the pane's module so Monaco's language is already in place.
const DiffPane    = lazy(() => loadMonacoPane().then(() => import('./DiffPane')))
const PdfPreview  = lazy(() => import('./PdfPreview'))
const DocxPreview = lazy(() => import('./DocxPreview'))
const XlsxPreview = lazy(() => import('./XlsxPreview'))
const PptxPreview = lazy(() => import('./PptxPreview'))
const OfficePreview = lazy(() => import('./OfficePreview'))
const DocPreview = lazy(() => import('./DocPreview'))
const OldPptPreview = lazy(() => import('./OldPptPreview'))

function PreviewFallback() {
  return (
    <div className="h-full flex items-center justify-center bg-bg-primary">
      <div className="w-5 h-5 border border-fg-muted border-t-accent-blue rounded-full animate-spin" />
    </div>
  )
}

function saveActiveFile() {
  const st = useEditorStore.getState()
  const path = st.activePane === 'split' ? st.splitActiveFilePath : st.activeFilePath
  if (path) void st.saveFile(path)
}

/** The buttons that extensions add to the tab bar for what is open now. */
function TitleButtons() {
  const installed = useExtensionsStore(s => s.installed)
  const off = useSettingsStore(s => s.disabledExtensions)
  useContextStore()
  return <>{installed.filter(e => e.code && !off.includes(e.id)).flatMap(e => menuOf(e, 'editor/title')).filter(m => m.group === 'navigation').map(m => <CommandButton key={m.command.id} command={m.command} />)}</>
}

function FileContent({ file, pane }: { file: OpenFile; pane: PaneId }) {
  const t = useT()

  if (file.kind === 'image') {
    return (
      <div className="h-full flex items-center justify-center overflow-auto p-6 bg-bg-primary">
        <img src={file.content} alt={file.name} className="max-w-full max-h-full object-contain" />
      </div>
    )
  }

  if (file.kind === 'video') {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-bg-primary">
        <video src={file.content} controls className="max-w-full max-h-full" />
      </div>
    )
  }

  if (file.kind === 'audio') {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-bg-primary">
        <audio src={file.content} controls className="w-full max-w-md" />
      </div>
    )
  }

  if (file.kind === 'pdf') return <Suspense fallback={<PreviewFallback />}><PdfPreview base64={file.content} /></Suspense>
  if (file.kind === 'docx' || file.kind === 'xlsx' || file.kind === 'pptx') {
    const base64 = file.content
    // A Word document saved with the old name, or the other way round: what's inside decides.
    const zip = base64.startsWith('UEsD')
    let ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (zip && /^(doc|ppt|xls)$/.test(ext)) ext += 'x'
    if (file.kind === 'pptx' && ext !== 'ppt' && ext !== 'odp') return <Suspense fallback={<PreviewFallback />}><PptxPreview base64={base64} /></Suspense>
    if (ext === 'xlsb') return <Suspense fallback={<PreviewFallback />}><XlsxPreview base64={base64} /></Suspense>
    return (
      <Suspense fallback={<PreviewFallback />}>
        <OfficePreview base64={base64} ext={ext} fallback={error => (
          ext === 'ppt' ? <OldPptPreview base64={base64} />
            : /^(doc|dot)$/.test(ext) ? <DocPreview base64={base64} />
            : ext === 'odt' || ext === 'odp' ? <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
              : file.kind === 'docx' ? <DocxPreview base64={base64} /> : <XlsxPreview base64={base64} />
        )} />
      </Suspense>
    )
  }

  if (file.kind === 'diff') return <Suspense fallback={<PreviewFallback />}><DiffPane file={file} /></Suspense>

  if (file.kind === 'binary') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4 bg-bg-primary select-none px-6 text-center">
        <FileIcon name={file.diffOf ?? file.name} size={92} />
        <div>
          <p className="text-base text-fg-primary font-medium break-all">{file.name}</p>
          <p className="text-xs text-fg-muted mt-1.5">{t('editor.cannotOpen')}</p>
        </div>
      </div>
    )
  }

  return <Suspense fallback={<PreviewFallback />}><MonacoPane file={file} pane={pane} /></Suspense>
}

/** One editor group: its own tab bar (with Split + "..." More Actions buttons) and content area. */
function PaneView({ pane }: { pane: PaneId }) {
  const t = useT()
  const openFiles   = useEditorStore(s => s.openFiles)
  const tabs        = useEditorStore(s => pane === 'split' ? s.splitTabs : s.primaryTabs)
  const activePath  = useEditorStore(s => pane === 'split' ? s.splitActiveFilePath : s.activeFilePath)
  const requestClose = useEditorStore(s => s.requestClose)
  const setActiveFile   = useEditorStore(s => s.setActiveFile)
  const setActivePane   = useEditorStore(s => s.setActivePane)
  const splitEditorRight = useEditorStore(s => s.splitEditorRight)
  const splitEditorDown  = useEditorStore(s => s.splitEditorDown)
  const closeSplitPane   = useEditorStore(s => s.closeSplitPane)
  const closeAllTabs     = useEditorStore(s => s.closeAllTabs)
  const closeSavedTabs   = useEditorStore(s => s.closeSavedTabs)

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  const files = tabs
    .map(p => openFiles.find(f => f.path === p))
    .filter((f): f is OpenFile => !!f)
  const activeFile = files.find(f => f.path === activePath)

  const menuItems: ContextMenuEntry[] = [
    { label: t('editor.splitRight'), onClick: () => { setActivePane(pane); splitEditorRight() } },
    { label: t('editor.splitDown'),  onClick: () => { setActivePane(pane); splitEditorDown() } },
    ...(pane === 'split' ? [{ label: t('editor.closeSplitEditor'), onClick: closeSplitPane }] : []),
    ...(menu ? entriesOf(enabledExtensions().filter(e => e.code).flatMap(e => menuOf(e, 'editor/title')).filter(m => m.group !== 'navigation'), id => runAnywhere(id)).reduce<ContextMenuEntry[]>((all, m) => all.length ? [...all, m] : [{ separator: true }, m], []) : []),
    { separator: true as const },
    { label: t('editor.closeAll'),   onClick: () => closeAllTabs(pane) },
    { label: t('editor.closeSaved'), onClick: () => closeSavedTabs(pane) }
  ]

  return (
    <div className="flex flex-col h-full" onMouseDownCapture={() => setActivePane(pane)}>
      {/* Tab bar — always shown (even with no tabs) so Split/More Actions stay reachable */}
      <div className="h-9 bg-bg-secondary border-b border-border-color flex items-stretch shrink-0">
        <div className="flex items-stretch overflow-x-auto flex-1 min-w-0">
          {files.length === 0 && (
            <div className="flex items-center px-3">
              <span className="text-xs text-fg-muted">{t('editor.noFilesOpen')}</span>
            </div>
          )}
          {files.map(f => {
            const active = f.path === activePath
            return (
              <div
                key={f.path}
                onClick={() => { setActiveFile(f.path, pane); setActivePane(pane) }}
                className={`flex items-center gap-1.5 px-3 border-r border-border-color cursor-pointer text-xs whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-bg-primary text-fg-primary border-t-[1.5px] border-t-accent-blue'
                    : 'bg-bg-tertiary text-fg-secondary hover:bg-bg-secondary hover:text-fg-primary'
                }`}
              >
                <span>{f.name}</span>
                <button
                  onClick={e => { e.stopPropagation(); requestClose([f.path], pane) }}
                  className="ml-0.5 flex items-center justify-center w-4 h-4 rounded hover:bg-bg-tertiary group"
                  title={t('editor.close')}
                >
                  {f.isDirty
                    ? <span className="w-2 h-2 rounded-full bg-current group-hover:hidden" />
                    : null}
                  <X size={11} className={f.isDirty ? 'hidden group-hover:block' : 'opacity-40 hover:opacity-100'} />
                </button>
              </div>
            )
          })}
        </div>
        <div className="flex items-center gap-0.5 px-1 shrink-0 border-l border-border-color">
          <TitleButtons />
          <button
            onClick={e => {
              setActivePane(pane)
              if (e.altKey) splitEditorDown()
              else splitEditorRight()
            }}
            title={`${t('editor.splitRight')} (Ctrl+L)  ·  Alt: ${t('editor.splitDown')} (Ctrl+Alt+L)`}
            className="text-fg-secondary hover:text-fg-primary p-1 rounded hover:bg-bg-tertiary transition-colors"
          >
            <SplitSquareHorizontal size={14} />
          </button>
          <button
            onClick={e => setMenu({ x: e.clientX, y: e.clientY })}
            title={t('explorer.moreActions')}
            className="text-fg-secondary hover:text-fg-primary p-1 rounded hover:bg-bg-tertiary transition-colors"
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden bg-bg-primary">
        {/* All of them, the ones behind hidden: taken out of the window, their pages would start again. */}
        {files.filter(f => f.kind === 'webview').map(f => <WebviewTab key={f.path} file={f} visible={f === activeFile} />)}
        {activeFile ? activeFile.kind !== 'webview' && <FileContent file={activeFile} pane={pane} /> : (
          <div className="h-full flex items-center justify-center bg-bg-primary select-none">
            <div className="text-center">
              <p className="text-6xl font-bold font-mono text-fg-faint mb-3 tracking-tight">CG</p>
              <p className="text-xs text-fg-muted">{t('editor.openFromExplorer')}</p>
            </div>
          </div>
        )}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}

    </div>
  )
}

/** Lays out one pane, or two side by side / stacked once split — the single mount point for the Ctrl+S and Ctrl+L / Ctrl+Alt+L split shortcuts, so they never double-fire once a second pane exists. */
export default function Editor() {
  const splitDirection  = useEditorStore(s => s.splitDirection)
  const splitSize       = useEditorStore(s => s.splitSize)
  const resizeSplit     = useEditorStore(s => s.resizeSplit)
  const splitEditorRight = useEditorStore(s => s.splitEditorRight)
  const splitEditorDown  = useEditorStore(s => s.splitEditorDown)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey) return
      // In the terminal these belong to the shell (Ctrl+L clears, Ctrl+S pauses).
      if ((e.target as HTMLElement | null)?.closest?.('.xterm')) return
      const key = e.key.toLowerCase()
      if (key === 'l') {
        e.preventDefault()
        e.stopPropagation()
        if (e.altKey) splitEditorDown()
        else splitEditorRight()
        return
      }
      if (key === 's' && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        saveActiveFile()
      }
    }
    // Capture phase: Monaco has its own Ctrl+L and stops the event before it would get here.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [splitEditorRight, splitEditorDown])

  if (splitDirection === 'none') {
    return <PaneView pane="primary" />
  }

  if (splitDirection === 'right') {
    return (
      <div
        className="grid h-full w-full min-w-0 min-h-0"
        style={{ gridTemplateColumns: `1fr 4px ${splitSize}px`, gridTemplateAreas: `"primary handle split"` }}
      >
        <div style={{ gridArea: 'primary' }} className="min-w-0 min-h-0 overflow-hidden"><PaneView pane="primary" /></div>
        <div style={{ gridArea: 'handle' }}><ResizeHandle direction="horizontal" onResize={resizeSplit} /></div>
        <div style={{ gridArea: 'split' }} className="min-w-0 min-h-0 overflow-hidden"><PaneView pane="split" /></div>
      </div>
    )
  }

  return (
    <div
      className="grid h-full w-full min-w-0 min-h-0"
      style={{ gridTemplateRows: `1fr 4px ${splitSize}px`, gridTemplateAreas: `"primary" "handle" "split"` }}
    >
      <div style={{ gridArea: 'primary' }} className="min-w-0 min-h-0 overflow-hidden"><PaneView pane="primary" /></div>
      <div style={{ gridArea: 'handle' }}><ResizeHandle direction="vertical" onResize={resizeSplit} /></div>
      <div style={{ gridArea: 'split' }} className="min-w-0 min-h-0 overflow-hidden"><PaneView pane="split" /></div>
    </div>
  )
}
