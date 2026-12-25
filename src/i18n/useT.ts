import { useCallback } from 'react'
import { useSettingsStore } from '@/stores/settingsStore'
import { translations, type TranslationKey } from './translations'

export function useT() {
  const language = useSettingsStore(s => s.language)
  return useCallback(
    (key: TranslationKey) => translations[language][key] ?? translations.en[key],
    [language]
  )
}
