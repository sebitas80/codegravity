import { create } from 'zustand'

/** 'missing' is not installed; 'failed' is installed but ended or never answered. */
export type LspStatus = 'stopped' | 'starting' | 'running' | 'missing' | 'failed'

interface LspState {
  /** By server name. */
  status: Record<string, LspStatus>
  /** Monaco's id of the language of the file in front. */
  language: string
  setStatus: (name: string, status: LspStatus) => void
}

export const useLspStore = create<LspState>(set => ({
  language: '',
  status: {},
  setStatus: (name, status) => set(s => ({ status: { ...s.status, [name]: status } }))
}))
