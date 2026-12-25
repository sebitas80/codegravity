import { useEffect, useMemo, useState } from 'react'
import { editor } from 'monaco-editor'
import { useSettingsStore } from '@/stores/settingsStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { grammarRules, onRepaint } from './grammars'
import { toMonacoTheme } from './theme'

const semantic = (light: boolean): editor.ITokenThemeRule[] => Object.entries(light
  ? { 'class interface struct enum type typeParameter namespace': '267f99', 'function method macro decorator': '795e26', 'variable parameter property': '001080', 'enumMember variable.readonly property.readonly': '0070c1' }
  : { 'class interface struct enum type typeParameter namespace': '4ec9b0', 'function method macro decorator': 'dcdcaa', 'variable parameter property': '9cdcfe', 'enumMember variable.readonly property.readonly': '4fc1ff' }
).flatMap(([names, foreground]) => names.split(' ').map(token => ({ token, foreground })))

/** Defines the theme Monaco has to use and gives its name. */
export function defineMonacoTheme(): string {
  const { theme } = useExtensionsStore.getState(), light = useSettingsStore.getState().theme === 'light', own = grammarRules()
  try {
    if (theme) {
      const data = toMonacoTheme(theme)
      editor.defineTheme('extension', { ...data, rules: [...data.rules, ...own] })
      return 'extension'
    }
  } catch (err) { console.debug('theme', err) } // One that Monaco rejects must not take the window down.
  const name = light ? 'app-light' : 'app-dark'
  editor.defineTheme(name, { base: light ? 'vs' : 'vs-dark', inherit: true, colors: {}, rules: [...semantic(light), ...own] })
  return name
}

const listeners = new Set<() => void>()
onRepaint(() => listeners.forEach(run => run()))

/** The name of the theme Monaco has to use, defined with all its colours. */
export function useMonacoTheme(): string {
  const base = useSettingsStore(s => s.theme)
  const theme = useExtensionsStore(s => s.theme)
  const [round, setRound] = useState(0)
  useEffect(() => { const run = () => setRound(r => r + 1); listeners.add(run); return () => { listeners.delete(run) } }, [])
  return useMemo(defineMonacoTheme, [base, theme, round])
}
