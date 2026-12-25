import { create } from 'zustand'
import { saveConfig } from '@/services/ipc-client'
import { forgetPictures, readIconTheme, type IconTheme } from '@/extensions/icons'
import { readTheme, toCssVariables, type ExtensionTheme } from '@/extensions/theme'
import { sendTheme, setHosts, stopHost } from '@/extensions/host'
import type { InstallProgress, Theme } from '@/types'
import { useSettingsStore } from './settingsStore'

export interface InstalledExtension {
  id: string
  name: string
  description: string
  version: string
  themes: { label: string; path: string; base: Theme }[]
  iconThemes: { label: string; path: string }[]
  snippets: { language?: string; path: string }[]
  /** It runs its own code: see extensions/host.ts. */
  code: boolean
  contributes: Record<string, any>
  activationEvents: string[]
  /** The languages it defines, by file ending. */
  languages: Record<string, string>
  /** A text of its package.json, translated. */
  text: (value: unknown) => string
}

interface ExtensionsState {
  installed: InstalledExtension[]
  /** The theme in use, if it comes from an extension. */
  theme: ExtensionTheme | null
  iconTheme: IconTheme | null
  load: () => Promise<void>
  /** `path` is the theme's file; null goes back to the app's own theme. */
  applyTheme: (id: string, path: string | null) => Promise<void>
  applyIconTheme: (id: string, path: string | null) => Promise<void>
  /** These resolve to an error to show, if there was one. `code`: the user agreed to let it run. */
  install: (id: string, code: boolean, onProgress: (p: InstallProgress) => void) => Promise<string | undefined>
  installFile: (path: string, code: boolean, onProgress: (p: InstallProgress) => void) => Promise<string | undefined>
  remove: (id: string) => Promise<string | undefined>
  setEnabled: (id: string, enabled: boolean) => Promise<void>
}

const themeKey = (id: string, path: string) => `${id}|${path}`

export const useExtensionsStore = create<ExtensionsState>((set, get) => ({
  installed: [],
  theme: null,
  iconTheme: null,

  load: async () => {
    const { extensions } = await window.codegravity.extList()
    const installed = extensions.map(({ id, code, manifest, texts }): InstalledExtension => {
      // "%name%" stands for a text kept in another file.
      const text = (value: unknown) => String(value ?? '').replace(/^%(.+)%$/, (all, key) => typeof texts?.[key] === 'string' ? texts[key] : texts?.[key]?.message ?? all)
      const { themes, snippets, iconThemes } = manifest.contributes ?? {}
      return {
        id,
        name: text(manifest.displayName) || manifest.name,
        description: text(manifest.description),
        version: String(manifest.version ?? ''),
        themes: (Array.isArray(themes) ? themes : []).filter((t: any) => /\.jsonc?$/i.test(t?.path)).map((t: any) => ({
          label: text(t.label) || text(t.id) || t.path, path: t.path, base: /^(vs|hc-light)$/.test(t.uiTheme) ? 'light' as const : 'dark' as const
        })),
        iconThemes: (Array.isArray(iconThemes) ? iconThemes : []).filter((t: any) => typeof t?.path === 'string').map((t: any) => ({ label: text(t.label) || text(t.id), path: t.path })),
        snippets: (Array.isArray(snippets) ? snippets : []).filter((s: any) => typeof s?.path === 'string'),
        code,
        contributes: manifest.contributes ?? {},
        activationEvents: Array.isArray(manifest.activationEvents) ? manifest.activationEvents.filter((e: unknown) => typeof e === 'string') : [],
        languages: Object.fromEntries([manifest.contributes?.languages ?? []].flat().flatMap((l: any) => [l?.extensions ?? []].flat().map((e: string) => [String(e).replace(/^\./, '').toLowerCase(), l.id]))),
        text
      }
    })
    set({ installed: installed.sort((a, b) => a.name.localeCompare(b.name)) })
    await runEnabled()
  },

  applyTheme: async (id, path) => {
    const settings = useSettingsStore.getState()
    const chosen = get().installed.find(e => e.id === id)?.themes.find(t => t.path === path)
    if (chosen) {
      const theme = await readTheme(id, chosen.path, chosen.base)
      settings.setTheme(chosen.base)
      settings.setExtensionTheme(themeKey(id, chosen.path))
      set({ theme })
    } else {
      settings.setExtensionTheme('')
      set({ theme: null })
    }
    await saveConfig(useSettingsStore.getState().toConfig())
  },

  applyIconTheme: async (id, path) => {
    set({ iconTheme: path ? await readIconTheme(id, path) : null })
    useSettingsStore.setState({ iconTheme: path ? themeKey(id, path) : '' })
    await saveConfig(useSettingsStore.getState().toConfig())
  },

  install: async (id, code, onProgress) => {
    forgetPictures()
    // Windows doesn't let a running program's files be replaced.
    const res = await stopHost(id).then(() => window.codegravity.extInstall(id, code, onProgress))
    await get().load()
    return res.success ? undefined : res.error
  },

  installFile: async (path, code, onProgress) => {
    if (code) await setHosts([])
    const res = await window.codegravity.extInstallFile(path, code, onProgress)
    await get().load()
    return res.success ? undefined : res.error
  },

  remove: async id => {
    if (useSettingsStore.getState().extensionTheme.startsWith(`${id}|`)) await get().applyTheme(id, null)
    if (useSettingsStore.getState().iconTheme.startsWith(`${id}|`)) await get().applyIconTheme(id, null)
    await stopHost(id)
    let res = await window.codegravity.extRemove(id)
    // Its programs may take a moment to let go of their files.
    for (let i = 0; i < 5 && !res.success; i++) { await new Promise(r => setTimeout(r, 600)); res = await window.codegravity.extRemove(id) }
    await get().load()
    return res.success ? undefined : res.error
  },

  setEnabled: async (id, enabled) => {
    const others = useSettingsStore.getState().disabledExtensions.filter(e => e !== id)
    useSettingsStore.setState({ disabledExtensions: enabled ? others : [...others, id] })
    await runEnabled()
    await saveConfig(useSettingsStore.getState().toConfig())
  }
}))

function runEnabled() {
  const off = useSettingsStore.getState().disabledExtensions
  return setHosts(useExtensionsStore.getState().installed.filter(e => e.code && !off.includes(e.id)))
}

const root = document.documentElement
let applied: string[] = []
useExtensionsStore.subscribe((state, before) => {
  if (state.theme === before.theme) return
  applied.forEach(name => root.style.removeProperty(name))
  const variables = state.theme ? toCssVariables(state.theme) : {}
  applied = Object.keys(variables)
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value)
  void sendTheme()
})
useSettingsStore.subscribe((state, before) => { if (state.theme !== before.theme) setTimeout(sendTheme) })

/** Loads what is installed and the theme that was in use. Never fails: a broken theme is just not applied. */
export async function startExtensions() {
  try {
    await useExtensionsStore.getState().load()
    const [id, path] = useSettingsStore.getState().extensionTheme.split('|')
    const saved = useExtensionsStore.getState().installed.find(e => e.id === id)?.themes.find(t => t.path === path)
    if (saved) useExtensionsStore.setState({ theme: await readTheme(id, saved.path, saved.base) })
    const [icons, file] = useSettingsStore.getState().iconTheme.split('|')
    if (useExtensionsStore.getState().installed.find(e => e.id === icons)?.iconThemes.some(t => t.path === file)) useExtensionsStore.setState({ iconTheme: await readIconTheme(icons, file) })
  } catch (err) { console.debug('extensions', err) }
}
