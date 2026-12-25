import { create } from 'zustand'
import { restartHosts } from '@/extensions/host'
import type { ExtensionDetails, InstallProgress } from '@/types'
import { holdHosts, useExtensionsStore } from './extensionsStore'

/** Installing, updating and removing extensions. It lives here and not in the panel so that it goes on, and can be seen, whatever is on screen. */

type Details = Extract<ExtensionDetails, { success: true }>
export interface InstallTask { id: string; name: string; progress: InstallProgress | null }
export interface Consent { details: Details; others: { id: string; name: string }[]; answer: (choice: 'all' | 'data' | null) => void }

interface InstallState {
  tasks: Record<string, InstallTask>
  errors: { id: string; name: string; error: string }[]
  /** Extensions with code that wait for the user to agree, one question at a time. */
  asking: Consent[]
  newer: Record<string, string>
  install: (id: string, name: string, agreed?: boolean) => Promise<void>
  installFile: () => Promise<void>
  remove: (id: string, name: string) => Promise<void>
  getNode: () => Promise<void>
  dismiss: (id: string) => void
  lookForUpdates: () => void
}

/** VS Code brings these inside; what others use of them is in the host itself. */
const isBuiltIn = (id: string) => /^vscode\./i.test(id)
const MAX_OTHERS = 60
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export const useInstallStore = create<InstallState>((set, get) => {
  const show = (id: string, change: Partial<InstallTask>) => set(s => s.tasks[id] ? { tasks: { ...s.tasks, [id]: { ...s.tasks[id], ...change } } } : {})
  const dismiss = (id: string) => set(s => ({ errors: s.errors.filter(e => e.id !== id) }))

  /** Runs one task for each extension at most, and keeps its error, if any. */
  async function run(id: string, name: string, work: () => Promise<string | void>) {
    if (get().tasks[id]) return
    dismiss(id)
    set(s => ({ tasks: { ...s.tasks, [id]: { id, name, progress: null } } }))
    const error = await work().catch(err => String(err?.message ?? err))
    set(s => { const { [id]: _, ...tasks } = s.tasks; return { tasks, errors: error ? [...s.errors, { id, name, error }] : s.errors } })
  }

  const ask = (details: Details, others: Consent['others']) => new Promise<'all' | 'data' | null>(resolve => {
    const question: Consent = { details, others, answer: choice => { set(s => ({ asking: s.asking.filter(q => q !== question) })); resolve(choice) } }
    set(s => ({ asking: [...s.asking, question] }))
  })

  /** The ones it needs or is a pack of, and the ones those need, that aren't installed. In the order to install them. */
  async function othersOf(details: Details): Promise<{ found: { id: string; details: Details }[]; missing: string[] }> {
    const found: { id: string; details: Details }[] = [], missing: string[] = [], seen = new Set<string>()
    let next = [...details.needs.map(id => ({ id, needed: true })), ...details.pack.map(id => ({ id, needed: false }))]
    while (next.length && found.length < MAX_OTHERS) {
      const wanted = next.filter(({ id }) => {
        const known = seen.has(id.toLowerCase()) || isBuiltIn(id) || useExtensionsStore.getState().installed.some(e => same(e.id, id))
        seen.add(id.toLowerCase())
        return !known
      })
      const looked = await Promise.all(wanted.map(async w => ({ ...w, details: await window.codegravity.extDetails(w.id) })))
      next = []
      for (const { id, needed, details } of looked) {
        if (details.success) {
          found.unshift({ id, details })
          next.push(...details.needs.map(n => ({ id: n, needed: true })), ...details.pack.map(n => ({ id: n, needed: false })))
        } else if (needed) missing.push(id)
      }
    }
    return { found, missing }
  }

  async function add(id: string, details: ExtensionDetails, agreed: boolean, install: (code: boolean, onProgress: (p: InstallProgress) => void) => Promise<string | undefined>) {
    if (!details.success) return details.error
    const { found, missing } = await othersOf(details)
    let code = details.code
    if ((details.code && !agreed) || found.some(o => o.details.code)) {
      const choice = await ask(details, found.map(o => ({ id: o.id, name: o.details.name || o.id })))
      if (!choice) return
      code = details.code && choice === 'all'
      if (choice === 'data') found.length = 0
    }
    const onProgress = (progress: InstallProgress) => show(id, { progress })
    const name = get().tasks[id]?.name ?? id
    return holdHosts(async () => {
      for (const other of found) {
        if (get().tasks[other.id]) continue
        show(id, { name: `${name}: ${other.details.name || other.id}`, progress: null })
        const error = await useExtensionsStore.getState().install(other.id, other.details.code, onProgress)
        if (error && details.needs.some(n => same(n, other.id))) return error
      }
      show(id, { name, progress: null })
      return await install(code, onProgress) ?? (missing.length ? `t:extensions.missing:${missing.join(', ')}` : undefined)
    })
  }

  return {
    tasks: {}, errors: [], asking: [], newer: {}, dismiss,

    install: (id, name, agreed = false) => run(id, name, async () =>
      add(id, await window.codegravity.extDetails(id), agreed, (code, onProgress) => useExtensionsStore.getState().install(id, code, onProgress))),

    installFile: async () => {
      const { path } = await window.codegravity.extPickFile()
      if (!path) return
      const details = await window.codegravity.extDetailsFile(path)
      const id = details.success ? details.id : path
      await run(id, (details.success && details.name) || id, () => add(id, details, false, (code, onProgress) => useExtensionsStore.getState().install(id, code, onProgress, path)))
    },

    remove: (id, name) => run(id, name, () => useExtensionsStore.getState().remove(id)),

    getNode: () => run('node', 'Node.js', async () => {
      const res = await window.codegravity.nodeInstall(progress => show('node', { progress }))
      if (res.success) await restartHosts()
      return res.error
    }),

    // Those with code get new versions often, and may stop working with their service if they fall behind.
    lookForUpdates: () => {
      for (const { id, version, code } of useExtensionsStore.getState().installed) if (code) {
        void window.codegravity.extDetails(id).then(d => { if (d.success && d.version && d.version !== version) set(s => ({ newer: { ...s.newer, [id]: d.version } })) })
      }
    }
  }
})

export const percentOf = (task: InstallTask) => task.progress?.total ? Math.floor(task.progress.done / task.progress.total * 100) : null
