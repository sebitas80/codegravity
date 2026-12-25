import type { TranslationKey } from './types'

/**
 * Messages that travel through stores or IPC as plain strings can carry a translation key
 * as "t:<key>" or "t:<key>:<suffix>" (the suffix is appended untranslated, e.g. a file name
 * or host). Anything else is shown as-is.
 */
export function renderMessage(t: (key: TranslationKey) => string, raw: string): string {
  if (!raw.startsWith('t:')) return raw
  const remainder = raw.slice(2)
  const idx = remainder.indexOf(':')
  if (idx === -1) return t(remainder as TranslationKey)
  const key = remainder.slice(0, idx)
  const suffix = remainder.slice(idx + 1)
  return `${t(key as TranslationKey)} ${suffix}`.trim()
}
