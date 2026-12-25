import type { Language } from '@/types'

/**
 * Monaco ships its own UI strings (find widget, context menu, command palette) for some
 * languages. They are read from a global when Monaco's modules first evaluate, so this must
 * run before monaco-editor is imported — the language therefore applies from app start.
 * Hindi, Arabic and Indonesian have no Monaco translation and stay in English.
 */
const LOADERS: Partial<Record<Language, () => Promise<unknown>>> = {
  es: () => import('monaco-editor/esm/nls.messages.es.js'),
  fr: () => import('monaco-editor/esm/nls.messages.fr.js'),
  de: () => import('monaco-editor/esm/nls.messages.de.js'),
  pt: () => import('monaco-editor/esm/nls.messages.pt-br.js'),
  zh: () => import('monaco-editor/esm/nls.messages.zh-cn.js'),
  ru: () => import('monaco-editor/esm/nls.messages.ru.js'),
  ja: () => import('monaco-editor/esm/nls.messages.ja.js'),
  ko: () => import('monaco-editor/esm/nls.messages.ko.js'),
  it: () => import('monaco-editor/esm/nls.messages.it.js'),
  tr: () => import('monaco-editor/esm/nls.messages.tr.js')
}

export async function loadMonacoLocale(language: Language): Promise<void> {
  await LOADERS[language]?.()
}
