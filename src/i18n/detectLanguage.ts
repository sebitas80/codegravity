import type { Language } from '@/types'
import { LOCALES } from './locales'

/** The OS/browser language, if CodeGravity has a translation for it; English otherwise. */
export function detectSystemLanguage(): Language {
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const tag of tags) {
    let base = (tag ?? '').toLowerCase().split('-')[0]
    if (base === 'in') base = 'id' // legacy code for Indonesian
    if (base in LOCALES) return base as Language
  }
  return 'en'
}
