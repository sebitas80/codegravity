import { loadMonacoLocale } from '@/monaco-locale'
import { useSettingsStore } from '@/stores/settingsStore'

let pane: Promise<typeof import('@/components/MonacoPane')> | undefined

/**
 * Loads the code editor, once. Monaco reads its interface language the moment its modules first
 * run, so the language has to be in place before importing anything that uses it.
 */
export function loadMonacoPane() {
  pane ??= loadMonacoLocale(useSettingsStore.getState().language)
    .catch(() => { /* falls back to Monaco's English */ })
    .then(() => import('@/components/MonacoPane'))
  return pane
}
