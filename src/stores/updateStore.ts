import { create } from 'zustand'
import { useEditorStore } from './editorStore'
import { useSettingsStore } from './settingsStore'

const FIRST_CHECK_MS = 5_000
const CHECK_EVERY_MS = 6 * 60 * 60_000

interface UpdateState {
  /** A version newer than this one, if there is any. */
  version: string | null
  dialogOpen: boolean
  /** 'saveFirst' while there are unsaved files, which installing would lose. */
  status: 'idle' | 'checking' | 'upToDate' | 'saveFirst' | 'downloading' | 'failed'
  percent: number
  error: string

  /** Checks by hand: opens the dialog and always says how it went. */
  checkNow: () => Promise<void>
  /** Checks in the background: only speaks when there is a new version. */
  checkQuietly: () => Promise<void>
  install: () => Promise<void>
  openDialog: () => void
  closeDialog: () => void
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  version: null,
  dialogOpen: false,
  status: 'idle',
  percent: 0,
  error: '',

  checkNow: async () => {
    if (get().status === 'downloading') { set({ dialogOpen: true }); return }
    set({ dialogOpen: true, status: 'checking', error: '' })
    const res = await window.codegravity.updateCheck()
    if (!res.success) set({ status: 'failed', error: res.error ?? '' })
    else set({ version: res.version ?? null, status: res.version ? 'idle' : 'upToDate' })
  },

  checkQuietly: async () => {
    if (get().status === 'downloading' || get().dialogOpen) return
    const res = await window.codegravity.updateCheck()
    if (res.success && !get().dialogOpen) set({ version: res.version ?? null })
  },

  install: async () => {
    if (useEditorStore.getState().openFiles.some(f => f.isDirty)) { set({ status: 'saveFirst' }); return }
    set({ status: 'downloading', percent: 0, error: '' })
    const res = await window.codegravity.updateInstall((downloaded, total) => {
      if (total) set({ percent: Math.round(downloaded / total * 100) })
    })
    set(res.success ? { status: 'idle' } : { status: 'failed', error: res.error ?? '' })
  },

  openDialog: () => set(s => ({ dialogOpen: true, status: s.status === 'downloading' ? s.status : 'idle' })),
  closeDialog: () => set({ dialogOpen: false })
}))

/** Looks for updates a moment after starting and a few times a day, unless turned off in Settings. */
export function startUpdateChecks(): () => void {
  const check = () => { if (useSettingsStore.getState().autoUpdate) void useUpdateStore.getState().checkQuietly() }
  const first = setTimeout(check, FIRST_CHECK_MS)
  const timer = setInterval(check, CHECK_EVERY_MS)
  return () => { clearTimeout(first); clearInterval(timer) }
}
