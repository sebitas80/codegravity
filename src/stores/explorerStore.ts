import { create } from 'zustand'
import type { FileEntry } from '@/types'
import { useEditorStore } from './editorStore'
import { dirname, joinPath } from '@/utils/path'

/** Marker for "no OS error text available" — FileTree shows only the translated headline. */
export const CANNOT_READ = 't:explorer.cannotReadDir'

type NewItemMode = 'file' | 'folder' | null
interface MoveRecord { from: string; to: string }

const MAX_MOVE_HISTORY = 20

function hiddenStorageKey(root: string) {
  return `cg.hiddenPaths:${root}`
}

function loadHiddenPaths(root: string): string[] {
  try {
    const raw = localStorage.getItem(hiddenStorageKey(root))
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

function saveHiddenPaths(root: string, paths: string[]) {
  try { localStorage.setItem(hiddenStorageKey(root), JSON.stringify(paths)) } catch { /* storage unavailable, hiding just won't survive a restart */ }
}

interface ExplorerState {
  rootPath: string
  entries: FileEntry[]
  childrenCache: Record<string, FileEntry[]>
  expanded: Record<string, boolean>
  loadingPaths: Record<string, boolean>
  loading: boolean
  error: string
  /** Why the last user action (create, move, delete, branch switch…) failed — shown in a dialog until dismissed. */
  opError: string
  setOpError: (message: string) => void
  newItemMode: NewItemMode
  /** Moves made via drag-and-drop, most recent last — Ctrl+Z pops and reverses one. */
  moveHistory: MoveRecord[]
  /** Paths dimmed (grayed icon+name) via the right-click "Hide" action — persisted per-workspace in localStorage. Hidden entries stay visible; a hidden folder dims its whole subtree. */
  hiddenPaths: string[]

  init: (rootPath: string) => Promise<void>
  toggle: (path: string) => Promise<void>
  refresh: () => Promise<void>
  refreshDir: (path: string) => Promise<void>
  collapseAll: () => void
  setNewItemMode: (mode: NewItemMode) => void
  /** Moves `from` to `to` on disk, keeps any open editor tab pointed at the new path, and refreshes the affected folders. `record=false` is used internally by undo, so undoing never creates its own undo entry. */
  moveEntry: (from: string, to: string, record?: boolean) => Promise<boolean>
  undoLastMove: () => Promise<void>
  /** Deletes a file or folder (recursively) and closes any open editor tab under it. */
  deleteEntry: (path: string) => Promise<boolean>
  /** Copies a file or folder (recursively) to a sibling path with a new name. */
  duplicateEntry: (path: string, newName: string) => Promise<boolean>
  hidePath: (path: string) => void
  unhidePath: (path: string) => void
}

export const useExplorerStore = create<ExplorerState>((set, get) => ({
  rootPath: '',
  entries: [],
  childrenCache: {},
  expanded: {},
  loadingPaths: {},
  loading: false,
  error: '',
  opError: '',
  newItemMode: null,
  moveHistory: [],
  hiddenPaths: [],

  setOpError: (message) => set({ opError: message }),

  init: async (rootPath) => {
    // The panel remounts every time it's shown again: keep the folders the user had expanded.
    if (rootPath === get().rootPath && !get().error) { await get().refresh(); return }
    set({ rootPath, loading: true, error: '', childrenCache: {}, expanded: {}, moveHistory: [], hiddenPaths: loadHiddenPaths(rootPath) })
    const res = await window.codegravity.fsReadDir(rootPath)
    if (get().rootPath !== rootPath) return // another folder was opened meanwhile
    if (res.success) set({ entries: res.entries, loading: false })
    else set({ error: res.error || CANNOT_READ, loading: false, entries: [] })
  },

  toggle: async (path) => {
    if (get().expanded[path]) {
      set(s => ({ expanded: { ...s.expanded, [path]: false } }))
      return
    }
    if (!get().childrenCache[path]) {
      set(s => ({ loadingPaths: { ...s.loadingPaths, [path]: true } }))
      const res = await window.codegravity.fsReadDir(path)
      set(s => ({
        childrenCache: { ...s.childrenCache, [path]: res.success ? res.entries : [] },
        loadingPaths: { ...s.loadingPaths, [path]: false }
      }))
    }
    set(s => ({ expanded: { ...s.expanded, [path]: true } }))
  },

  refresh: async () => {
    const { rootPath, expanded } = get()
    if (!rootPath) return
    const rootRes = await window.codegravity.fsReadDir(rootPath)
    const newCache: Record<string, FileEntry[]> = {}
    for (const p of Object.keys(expanded)) {
      if (!expanded[p]) continue
      const r = await window.codegravity.fsReadDir(p)
      if (r.success) newCache[p] = r.entries
    }
    if (get().rootPath !== rootPath) return
    set({
      entries: rootRes.success ? rootRes.entries : [],
      childrenCache: newCache,
      loading: false,
      error: rootRes.success ? '' : (rootRes.error || CANNOT_READ)
    })
  },

  /** Re-reads a single folder — used after a move so only the two affected folders refetch instead of the whole tree. */
  refreshDir: async (path) => {
    const res = await window.codegravity.fsReadDir(path)
    if (!res.success) return
    if (path === get().rootPath) {
      set({ entries: res.entries })
    } else {
      set(s => ({ childrenCache: { ...s.childrenCache, [path]: res.entries } }))
    }
  },

  collapseAll: () => set({ expanded: {} }),

  setNewItemMode: (mode) => set({ newItemMode: mode }),

  moveEntry: async (from, to, record = true) => {
    if (from === to) return true
    const res = await window.codegravity.fsMove(from, to)
    if (!res.success) { set({ opError: res.error ?? '' }); return false }

    useEditorStore.getState().renamePath(from, to)
    // Dimmed entries stay dimmed after a move or rename.
    set(s => {
      const next = s.hiddenPaths.map(p => p === from || p.startsWith(from + '/') || p.startsWith(from + '\\') ? to + p.slice(from.length) : p)
      saveHiddenPaths(s.rootPath, next)
      return { hiddenPaths: next }
    })

    const sourceParent = dirname(from)
    const destParent = dirname(to)
    await get().refreshDir(sourceParent)
    if (destParent !== sourceParent) await get().refreshDir(destParent)

    if (record) {
      set(s => ({ moveHistory: [...s.moveHistory, { from, to }].slice(-MAX_MOVE_HISTORY) }))
    }
    return true
  },

  undoLastMove: async () => {
    const history = get().moveHistory
    if (history.length === 0) return
    const last = history[history.length - 1]
    set({ moveHistory: history.slice(0, -1) })
    await get().moveEntry(last.to, last.from, false)
  },

  deleteEntry: async (path) => {
    const res = await window.codegravity.fsDelete(path)
    if (!res.success) { set({ opError: res.error ?? '' }); return false }

    const editor = useEditorStore.getState()
    for (const f of editor.openFiles) {
      if (f.path === path || f.path.startsWith(path + '/') || f.path.startsWith(path + '\\')) {
        editor.closeFileEverywhere(f.path)
      }
    }

    await get().refreshDir(dirname(path))
    return true
  },

  duplicateEntry: async (path, newName) => {
    const dest = joinPath(dirname(path), newName)
    const res = await window.codegravity.fsCopy(path, dest)
    if (!res.success) { set({ opError: res.error ?? '' }); return false }
    await get().refreshDir(dirname(path))
    return true
  },

  hidePath: (path) => set(s => {
    if (s.hiddenPaths.includes(path)) return s
    const next = [...s.hiddenPaths, path]
    saveHiddenPaths(s.rootPath, next)
    return { hiddenPaths: next }
  }),

  unhidePath: (path) => set(s => {
    const next = s.hiddenPaths.filter(p => p !== path)
    saveHiddenPaths(s.rootPath, next)
    return { hiddenPaths: next }
  })
}))
