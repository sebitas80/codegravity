import { useSettingsStore } from '@/stores/settingsStore'
import { translations, type TranslationKey } from './translations'

/** For what isn't a component: those use `useT`, which follows a change of language. */
export const translate = (key: TranslationKey) => translations[useSettingsStore.getState().language][key] ?? translations.en[key]
