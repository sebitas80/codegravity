import { create } from 'zustand'
import type { FileKind } from '@/utils/fileKind'
import { basename } from '@/utils/path'
import { useExplorerStore } from './explorerStore'

export type TerminalPosition = 'bottom' | 'left' | 'right'
/** One added by an extension is "view:" and its container's key (see extensions/contributions.ts). */
export type LeftPanel = 'explorer' | 'search' | 'agentRecord' | 'git' | 'extensions' | 'debug' | 'tests' | `view:${string}`
export type SplitDirection = 'none' | 'right' | 'down'
export type EditorPane = 'primary' | 'split'

export interface OpenFile {
  path: string
  name: string
  content: string
  isDirty: boolean
  kind: FileKind
  /** For kind 'diff': the older version (`content` is the newer one) and the file both belong to. */
  original?: string
  diffOf?: string
  /** For the page of an extension's own editor: the file it shows. */
  source?: string
  /** A text that isn't a file on disk: an extension made it. */
  readOnly?: boolean
}

/** What extensions add to saving, set by extensions/host.ts. */
export const saving = { before: async (_path: string): Promise<void> => {}, webview: async (_path: string): Promise<boolean> => false }

const SIDEBAR_MIN = 160, SIDEBAR_MAX = 480
const AGENT_MIN = 220, AGENT_MAX = 900
const TERMINAL_HEIGHT_MIN = 100, TERMINAL_HEIGHT_MAX = 600
const TERMINAL_WIDTH_MIN = 160, TERMINAL_WIDTH_MAX = 600
const SPLIT_MIN = 240, SPLIT_MAX = 900

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

interface EditorState {
  /** Content pool for every path open in either pane — a path is kept here exactly as long as `primaryTabs` or `splitTabs` still references it. */
  openFiles: OpenFile[]
  /** Ordered tab paths for the primary (left/top) pane. */
  primaryTabs: string[]
  /** Ordered tab paths for the split pane — empty and unused while `splitDirection === 'none'`. */
  splitTabs: string[]
  activeFilePath: string | null
  splitActiveFilePath: string | null
  /** Which pane new files open into and which pane's tabs global actions (Close All, etc.) target by default. */
  activePane: EditorPane
  splitDirection: SplitDirection
  leftPanel: LeftPanel | null
  agentPanelOpen: boolean
  /** What the right and the bottom panels show: '' is the app's own (the agent, the terminal). */
  rightView: string
  bottomView: string
  paletteOpen: boolean
  tasksOpen: boolean
  terminalVisible: boolean
  terminalPosition: TerminalPosition
  settingsOpen: boolean
  docsOpen: boolean
  shortcutsOpen: boolean
  pendingReveal: { path: string; line: number; column: number; length: number } | null
  /** Tabs with unsaved changes waiting for the save / don't save / cancel dialog. */
  closeRequests: { path: string; pane: EditorPane }[]

  sidebarWidth: number
  agentPanelWidth: number
  terminalHeight: number
  terminalWidth: number
  splitSize: number

  /** Opens into whichever pane is currently active (primary, unless the split pane was last focused). */
  openFile: (file: OpenFile) => void
  closeFile: (path: string, pane?: EditorPane) => void
  /** Closes a path in every pane that has it open — used when the underlying file itself is deleted/renamed away. */
  closeFileEverywhere: (path: string) => void
  /** Closes tabs, except that ones with unsaved changes are queued in `closeRequests` for the user to decide. */
  requestClose: (paths: string[], pane: EditorPane) => void
  /** Drops the first queued request (decided), or all of them (cancelled). */
  settleCloseRequest: (cancelAll?: boolean) => void
  setActiveFile: (path: string, pane?: EditorPane) => void
  setActivePane: (pane: EditorPane) => void
  setFileContent: (path: string, content: string) => void
  /** Same as setFileContent but leaves isDirty untouched — for syncing content that's already on disk (e.g. an AI-applied change), not a user edit. */
  setFileContentSilent: (path: string, content: string) => void
  markClean: (path: string) => void
  /** Rewrites the path of any open file at or under `oldPath` to the same relative spot under `newPath` — keeps tabs pointed at the right file after a move/rename in the Explorer. */
  renamePath: (oldPath: string, newPath: string) => void
  saveFile: (path: string) => Promise<boolean>
  /** Resolves to false if any file couldn't be saved. */
  saveAll: () => Promise<boolean>
  /** Re-reads open text files without unsaved changes — call after something else rewrote them on disk (git checkout, pull, discard). */
  reloadCleanFiles: () => Promise<void>
  cycleEditor: (dir: 1 | -1) => void
  /** Opens the split pane (if not already split) showing the given pane's current active file, or changes which side an existing split is on. */
  splitEditorRight: () => void
  splitEditorDown: () => void
  closeSplitPane: () => void
  closeAllTabs: (pane?: EditorPane) => void
  /** Closes every tab in the pane that has no unsaved changes. */
  closeSavedTabs: (pane?: EditorPane) => void
  setLeftPanel: (panel: LeftPanel | null) => void
  toggleAgentPanel: () => void
  toggleTerminal: () => void
  setTerminalVisible: (visible: boolean) => void
  setTerminalPosition: (pos: TerminalPosition) => void
  setSettingsOpen: (open: boolean) => void
  setDocsOpen: (open: boolean) => void
  setShortcutsOpen: (open: boolean) => void
  setPendingReveal: (r: { path: string; line: number; column: number; length: number } | null) => void

  resizeSidebar: (deltaPx: number) => void
  resizeAgentPanel: (deltaPx: number) => void
  resizeTerminal: (deltaPx: number) => void
  resizeSplit: (deltaPx: number) => void
}

/** Drops any pool entry no longer referenced by either pane's tab list — call after any tab-list mutation. */
function gcPool(openFiles: OpenFile[], primaryTabs: string[], splitTabs: string[]): OpenFile[] {
  return openFiles.filter(f => primaryTabs.includes(f.path) || splitTabs.includes(f.path))
}

/** Files being "typed" on screen by the AI reveal: their full content is already on disk, and the partial one must never be saved over it. */
const revealing = new Set<string>()
export const isRevealing = (path: string) => revealing.has(path)
export function setRevealing(path: string, on: boolean) {
  if (on) revealing.add(path)
  else revealing.delete(path)
}

export const useEditorStore = create<EditorState>((set, get) => ({
  openFiles: [],
  primaryTabs: [],
  splitTabs: [],
  activeFilePath: null,
  splitActiveFilePath: null,
  activePane: 'primary',
  splitDirection: 'none',
  leftPanel: 'explorer',
  agentPanelOpen: true,
  rightView: '',
  bottomView: '',
  paletteOpen: false,
  tasksOpen: false,
  terminalVisible: true,
  terminalPosition: 'bottom',
  settingsOpen: false,
  docsOpen: false,
  shortcutsOpen: false,
  pendingReveal: null,
  closeRequests: [],

  sidebarWidth: 208,
  agentPanelWidth: 288,
  terminalHeight: 176,
  terminalWidth: 256,
  splitSize: 480,

  openFile: (file) => {
    const pane = get().activePane === 'split' && get().splitDirection !== 'none' ? 'split' : 'primary'
    set(s => {
      // Reopening a file picks up what's on disk now, unless the tab holds unsaved edits.
      const openFiles = s.openFiles.some(f => f.path === file.path)
        ? s.openFiles.map(f => f.path === file.path && !f.isDirty && !revealing.has(f.path) ? file : f)
        : [...s.openFiles, file]
      if (pane === 'split') {
        const splitTabs = s.splitTabs.includes(file.path) ? s.splitTabs : [...s.splitTabs, file.path]
        return { openFiles, splitTabs, splitActiveFilePath: file.path }
      }
      const primaryTabs = s.primaryTabs.includes(file.path) ? s.primaryTabs : [...s.primaryTabs, file.path]
      return { openFiles, primaryTabs, activeFilePath: file.path }
    })
  },

  closeFile: (path, pane = 'primary') => {
    set(s => {
      if (pane === 'split') {
        const splitTabs = s.splitTabs.filter(p => p !== path)
        const splitActiveFilePath = s.splitActiveFilePath === path
          ? (splitTabs[splitTabs.length - 1] ?? null)
          : s.splitActiveFilePath
        const splitDirection = splitTabs.length === 0 ? 'none' : s.splitDirection
        const activePane = splitTabs.length === 0 ? 'primary' : s.activePane
        return {
          splitTabs, splitActiveFilePath, splitDirection, activePane,
          openFiles: gcPool(s.openFiles, s.primaryTabs, splitTabs)
        }
      }
      const primaryTabs = s.primaryTabs.filter(p => p !== path)
      const activeFilePath = s.activeFilePath === path
        ? (primaryTabs[primaryTabs.length - 1] ?? null)
        : s.activeFilePath
      return { primaryTabs, activeFilePath, openFiles: gcPool(s.openFiles, primaryTabs, s.splitTabs) }
    })
  },

  closeFileEverywhere: (path) => {
    get().closeFile(path, 'primary')
    get().closeFile(path, 'split')
  },

  requestClose: (paths, pane) => {
    const { openFiles, primaryTabs, splitTabs } = get()
    const otherTabs = pane === 'split' ? primaryTabs : splitTabs
    const ask: { path: string; pane: EditorPane }[] = []
    for (const path of paths) {
      const file = openFiles.find(f => f.path === path)
      // Still open in the other pane: closing this tab loses nothing.
      if (file?.isDirty && file.kind === 'text' && !otherTabs.includes(path)) ask.push({ path, pane })
      else get().closeFile(path, pane)
    }
    if (ask.length > 0) set({ closeRequests: ask })
  },

  settleCloseRequest: (cancelAll = false) => set(s => ({ closeRequests: cancelAll ? [] : s.closeRequests.slice(1) })),

  setActiveFile: (path, pane = 'primary') => set(
    pane === 'split' ? { splitActiveFilePath: path } : { activeFilePath: path }
  ),

  setActivePane: (pane) => set({ activePane: pane }),

  setFileContent: (path, content) => set(s => ({
    openFiles: s.openFiles.map(f => f.path === path && f.content !== content ? { ...f, content, isDirty: true } : f)
  })),

  setFileContentSilent: (path, content) => set(s => ({
    openFiles: s.openFiles.map(f => f.path === path ? { ...f, content } : f)
  })),

  markClean: (path) => set(s => ({
    openFiles: s.openFiles.map(f => f.path === path ? { ...f, isDirty: false } : f)
  })),

  renamePath: (oldPath, newPath) => set(s => {
    const remap = (p: string) => {
      if (p === oldPath) return newPath
      if (p.startsWith(oldPath + '/') || p.startsWith(oldPath + '\\')) {
        return newPath + p.slice(oldPath.length)
      }
      return p
    }
    return {
      openFiles: s.openFiles.map(f => {
        const path = remap(f.path)
        return path === f.path ? f : { ...f, path, name: basename(path) }
      }),
      primaryTabs: s.primaryTabs.map(remap),
      splitTabs: s.splitTabs.map(remap),
      activeFilePath: s.activeFilePath ? remap(s.activeFilePath) : s.activeFilePath,
      splitActiveFilePath: s.splitActiveFilePath ? remap(s.splitActiveFilePath) : s.splitActiveFilePath
    }
  }),

  saveFile: async (path) => {
    if (get().openFiles.find(f => f.path === path)?.kind === 'webview') return saving.webview(path)
    if (!get().openFiles.some(f => f.path === path && f.kind === 'text' && !f.readOnly)) return false
    if (revealing.has(path)) return true
    await saving.before(path)
    const file = get().openFiles.find(f => f.path === path)
    if (!file) return false
    const res = await window.codegravity.fsWriteFile(path, file.content)
    if (!res.success) useExplorerStore.getState().setOpError(res.error || path)
    // Anything typed while the write was in progress is still unsaved.
    if (res.success && get().openFiles.find(f => f.path === path)?.content === file.content) get().markClean(path)
    return res.success
  },

  saveAll: async () => {
    const dirty = get().openFiles.filter(f => f.isDirty && (f.kind === 'text' || f.kind === 'webview'))
    let allSaved = true
    for (const f of dirty) allSaved = await get().saveFile(f.path) && allSaved
    return allSaved
  },

  reloadCleanFiles: async () => {
    for (const f of get().openFiles.filter(f => f.kind === 'text' && !f.isDirty)) {
      const res = await window.codegravity.fsReadFile(f.path)
      if (!res.success || res.isBinary) continue
      if (!get().openFiles.find(o => o.path === f.path)?.isDirty) get().setFileContentSilent(f.path, res.content)
    }
  },

  cycleEditor: (dir) => {
    const { activePane, primaryTabs, splitTabs, activeFilePath, splitActiveFilePath } = get()
    const tabs = activePane === 'split' ? splitTabs : primaryTabs
    const current = activePane === 'split' ? splitActiveFilePath : activeFilePath
    if (tabs.length === 0) return
    const idx = tabs.findIndex(p => p === current)
    const next = tabs[(idx + dir + tabs.length) % tabs.length]
    set(activePane === 'split' ? { splitActiveFilePath: next } : { activeFilePath: next })
  },

  splitEditorRight: () => {
    const s = get()
    if (s.splitDirection !== 'none') { set({ splitDirection: 'right' }); return }
    if (!s.activeFilePath) return
    set({
      splitDirection: 'right',
      splitTabs: [s.activeFilePath],
      splitActiveFilePath: s.activeFilePath,
      activePane: 'split'
    })
  },

  splitEditorDown: () => {
    const s = get()
    if (s.splitDirection !== 'none') { set({ splitDirection: 'down' }); return }
    if (!s.activeFilePath) return
    set({
      splitDirection: 'down',
      splitTabs: [s.activeFilePath],
      splitActiveFilePath: s.activeFilePath,
      activePane: 'split'
    })
  },

  closeSplitPane: () => {
    // Closing the pane's last tab also closes the pane.
    if (get().splitTabs.length > 0) get().requestClose([...get().splitTabs], 'split')
    else set({ splitDirection: 'none', splitActiveFilePath: null, activePane: 'primary' })
  },

  closeAllTabs: (pane = 'primary') => {
    const tabs = pane === 'split' ? [...get().splitTabs] : [...get().primaryTabs]
    get().requestClose(tabs, pane)
  },

  closeSavedTabs: (pane = 'primary') => {
    const { openFiles, primaryTabs, splitTabs } = get()
    const tabs = pane === 'split' ? splitTabs : primaryTabs
    for (const path of tabs) {
      const file = openFiles.find(f => f.path === path)
      if (file && !file.isDirty) get().closeFile(path, pane)
    }
  },

  setLeftPanel: (panel) => set({ leftPanel: panel }),
  toggleAgentPanel: () => set(s => ({ agentPanelOpen: !s.agentPanelOpen })),
  toggleTerminal: () => set(s => ({ terminalVisible: !s.terminalVisible })),
  setTerminalVisible: (visible) => set({ terminalVisible: visible }),
  setTerminalPosition: (pos) => set({ terminalPosition: pos }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setDocsOpen: (open) => set({ docsOpen: open }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setPendingReveal: (r) => set({ pendingReveal: r }),

  resizeSidebar: (deltaPx) => set(s => ({
    sidebarWidth: clamp(s.sidebarWidth + deltaPx, SIDEBAR_MIN, SIDEBAR_MAX)
  })),

  resizeAgentPanel: (deltaPx) => set(s => ({
    agentPanelWidth: clamp(s.agentPanelWidth - deltaPx, AGENT_MIN, AGENT_MAX)
  })),

  resizeTerminal: (deltaPx) => set(s => {
    if (s.terminalPosition === 'bottom') {
      return { terminalHeight: clamp(s.terminalHeight - deltaPx, TERMINAL_HEIGHT_MIN, TERMINAL_HEIGHT_MAX) }
    }
    const signedDelta = s.terminalPosition === 'left' ? deltaPx : -deltaPx
    return { terminalWidth: clamp(s.terminalWidth + signedDelta, TERMINAL_WIDTH_MIN, TERMINAL_WIDTH_MAX) }
  }),

  resizeSplit: (deltaPx) => set(s => ({
    splitSize: clamp(s.splitSize - deltaPx, SPLIT_MIN, SPLIT_MAX)
  }))
}))
