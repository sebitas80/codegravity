import type { Language } from '@/types'
import { LOCALES } from './locales'
import type { UiStrings } from './types'

export type { TranslationKey } from './types'

export const translations = Object.fromEntries(
  Object.entries(LOCALES).map(([lang, locale]) => [lang, locale.ui])
) as Record<Language, UiStrings>
