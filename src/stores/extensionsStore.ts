import { create } from 'zustand'
import { saveConfig } from '@/services/ipc-client'
import { readTheme, toCssVariables, type ExtensionTheme } from '@/extensions/theme'
import type { Theme } from '@/types'
import { useSettingsStore } from './settingsStore'

export interface InstalledExtension {
  id: string
  name: string
  description: string
  version: string
  themes: { label: string; path: string; base: Theme }[]
  snippets: { language?: string; path: string }[]
}

interface ExtensionsState {
  installed: InstalledExtension[]
  /** The theme in use, if it comes from an extension. */
  theme: ExtensionTheme | null
  load: () => Promise<void>
  /** `path` is the theme's file; null goes back to the app's own theme. */
  applyTheme: (id: string, path: string | null) => Promise<void>
  /** Both resolve to an error to show, if there was one. */
  install: (id: string) => Promise<string | undefined>
  installFile: () => Promise<string | undefined>
  remove: (id: string) => Promise<void>
}

const themeKey = (id: string, path: string) => `${id}|${path}`

export const useExtensionsStore = create<ExtensionsState>((set, get) => ({
  installed: [],
  theme: null,

  load: async () => {
    const { extensions } = await window.codegravity.extList()
    const installed = extensions.map(({ id, manifest, texts }): InstalledExtension => {
      // "%name%" stands for a text kept in another file.
      const text = (value: unknown) => String(value ?? '').replace(/^%(.+)%$/, (all, key) => typeof texts?.[key] === 'string' ? texts[key] : texts?.[key]?.message ?? all)
      const { themes, snippets } = manifest.contributes ?? {}
      return {
        id,
        name: text(manifest.displayName) || manifest.name,
        description: text(manifest.description),
        version: String(manifest.version ?? ''),
        themes: (Array.isArray(themes) ? themes : []).filter((t: any) => /\.jsonc?$/i.test(t?.path)).map((t: any) => ({
          label: text(t.label) || text(t.id) || t.path, path: t.path, base: /^(vs|hc-light)$/.test(t.uiTheme) ? 'light' as const : 'dark' as const
        })),
        snippets: (Array.isArray(snippets) ? snippets : []).filter((s: any) => typeof s?.path === 'string')
      }
    })
    set({ installed: installed.sort((a, b) => a.name.localeCompare(b.name)) })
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

  install: async id => {
    const res = await window.codegravity.extInstall(id)
    await get().load()
    return res.success ? undefined : res.error
  },

  installFile: async () => {
    const { path } = await window.codegravity.extPickFile()
    if (!path) return
    const res = await window.codegravity.extInstallFile(path)
    await get().load()
    return res.success ? undefined : res.error
  },

  remove: async id => {
    if (useSettingsStore.getState().extensionTheme.startsWith(`${id}|`)) await get().applyTheme(id, null)
    await window.codegravity.extRemove(id)
    await get().load()
  }
}))

const root = document.documentElement
let applied: string[] = []
useExtensionsStore.subscribe((state, before) => {
  if (state.theme === before.theme) return
  applied.forEach(name => root.style.removeProperty(name))
  const variables = state.theme ? toCssVariables(state.theme) : {}
  applied = Object.keys(variables)
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value)
})

/** Loads what is installed and the theme that was in use. Never fails: a broken theme is just not applied. */
export async function startExtensions() {
  try {
    await useExtensionsStore.getState().load()
    const [id, path] = useSettingsStore.getState().extensionTheme.split('|')
    const saved = useExtensionsStore.getState().installed.find(e => e.id === id)?.themes.find(t => t.path === path)
    if (saved) useExtensionsStore.setState({ theme: await readTheme(id, saved.path, saved.base) })
  } catch (err) { console.debug('extensions', err) }
}
