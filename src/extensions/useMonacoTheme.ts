import { useMemo } from 'react'
import { editor } from 'monaco-editor'
import { useSettingsStore } from '@/stores/settingsStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { toMonacoTheme } from './theme'

/** The name of the theme Monaco has to use, defined if it comes from an extension. */
export function useMonacoTheme(): string {
  const base = useSettingsStore(s => s.theme)
  const theme = useExtensionsStore(s => s.theme)
  return useMemo(() => {
    try {
      if (theme) {
        editor.defineTheme('extension', toMonacoTheme(theme))
        return 'extension'
      }
    } catch (err) { console.debug('theme', err) } // One that Monaco rejects must not take the window down.
    return base === 'dark' ? 'vs-dark' : 'light'
  }, [base, theme])
}
