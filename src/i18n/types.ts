import type { enUi } from './locales/en'

export type TranslationKey = keyof typeof enUi
export type UiStrings = Record<TranslationKey, string>

export interface DocSection { heading: string; body: string[] }
export interface DocContent { title: string; intro: string; sections: DocSection[] }

export interface ShortcutItem { keys: string; description: string }
export interface ShortcutSection { heading: string; items: ShortcutItem[] }
export interface ShortcutContent { title: string; sections: ShortcutSection[] }

/** Everything one interface language provides. */
export interface Locale {
  /** The language's own name, shown in the Settings language picker. */
  label: string
  ui: UiStrings
  docs: DocContent
  shortcuts: ShortcutContent
}
