import type { Language } from '@/types'
import { LOCALES } from './locales'
import type { ShortcutContent } from './types'

export type { ShortcutItem, ShortcutSection, ShortcutContent } from './types'

export const shortcuts = Object.fromEntries(
  Object.entries(LOCALES).map(([lang, locale]) => [lang, locale.shortcuts])
) as Record<Language, ShortcutContent>
