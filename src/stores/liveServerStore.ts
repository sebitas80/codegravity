import { create } from 'zustand'
import { useExplorerStore } from './explorerStore'

interface LiveServerState {
  running: boolean
  port: number | null
  url: string
  starting: boolean
  error: string

  start: (root: string, openPath?: string) => Promise<void>
  stop: () => Promise<void>
}

export const useLiveServerStore = create<LiveServerState>((set, get) => ({
  running: false,
  port: null,
  url: '',
  starting: false,
  error: '',

  start: async (root, openPath) => {
    // Already running is fine: the main process restarts it on the requested page.
    if (get().starting) return
    set({ starting: true, error: '' })
    const res = await window.codegravity.liveServerStart(root, openPath)
    set(res.success
      ? { running: true, port: res.port, url: res.url, starting: false, error: '' }
      : { running: false, port: null, url: '', starting: false, error: res.error ?? '' })
    if (!res.success) useExplorerStore.getState().setOpError(res.error || 't:liveServer.previewFailed')
  },

  stop: async () => {
    await window.codegravity.liveServerStop()
    set({ running: false, port: null, url: '', error: '' })
  }
}))
