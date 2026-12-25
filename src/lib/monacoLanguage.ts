import * as monaco from 'monaco-editor'

// Build an extension/filename -> Monaco languageId map from Monaco's own
// registry, so EVERY language Monaco ships with is highlighted automatically.
let langByExt: Record<string, string> | null = null
let langByFilename: Record<string, string> | null = null

function buildLanguageMaps() {
  langByExt = {}
  langByFilename = {}
  for (const lang of monaco.languages.getLanguages()) {
    for (const ext of lang.extensions ?? []) langByExt[ext.toLowerCase()] = lang.id
    for (const fn of lang.filenames ?? []) langByFilename[fn.toLowerCase()] = lang.id
  }
}

export function getMonacoLanguage(name: string): string {
  if (!langByExt || !langByFilename) buildLanguageMaps()
  const lower = name.toLowerCase()
  if (langByFilename![lower]) return langByFilename![lower]
  const dot = lower.lastIndexOf('.')
  const ext = dot >= 0 ? lower.slice(dot) : ''
  return langByExt![ext] ?? 'plaintext'
}
