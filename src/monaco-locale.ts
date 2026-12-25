import type { Language } from '@/types'

/**
 * Monaco ships its own UI strings (find widget, context menu, command palette) for some
 * languages. They are read from a global when Monaco's modules first evaluate, so this must
 * run before monaco-editor is imported — the language therefore applies from app start.
 * Hindi, Arabic and Indonesian have no Monaco translation and stay in English.
 */
const LOADERS: Partial<Record<Language, () => Promise<unknown>>> = {
  es: () => import('monaco-editor/nls/lang/es.js'),
  fr: () => import('monaco-editor/nls/lang/fr.js'),
  de: () => import('monaco-editor/nls/lang/de.js'),
  pt: () => import('monaco-editor/nls/lang/pt-br.js'),
  zh: () => import('monaco-editor/nls/lang/zh-cn.js'),
  ru: () => import('monaco-editor/nls/lang/ru.js'),
  ja: () => import('monaco-editor/nls/lang/ja.js'),
  ko: () => import('monaco-editor/nls/lang/ko.js'),
  it: () => import('monaco-editor/nls/lang/it.js'),
  tr: () => import('monaco-editor/nls/lang/tr.js')
}

export async function loadMonacoLocale(language: Language): Promise<void> {
  await LOADERS[language]?.()
}
