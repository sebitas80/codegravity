import type { Language } from '@/types'
import { LOCALES } from './locales'
import type { DocContent } from './types'

export type { DocSection, DocContent } from './types'

export const docs = Object.fromEntries(
  Object.entries(LOCALES).map(([lang, locale]) => [lang, locale.docs])
) as Record<Language, DocContent>
