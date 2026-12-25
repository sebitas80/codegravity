import { create } from 'zustand'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { basename } from '@/utils/path'
import { globMatches } from './glob'

/** Which language each file is in, with VS Code's names, counting the languages that extensions add. */

const COMMON: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact', py: 'python', pyw: 'python', rs: 'rust', go: 'go', md: 'markdown', markdown: 'markdown',
  json: 'json', jsonc: 'jsonc', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cs: 'csharp', php: 'php', rb: 'ruby', yml: 'yaml', yaml: 'yaml', sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript',
  xml: 'xml', xsd: 'xml', svg: 'xml', sql: 'sql', swift: 'swift', kt: 'kotlin', kts: 'kotlin', lua: 'lua', r: 'r', pl: 'perl', pm: 'perl', dart: 'dart', bat: 'bat', cmd: 'bat', ps1: 'powershell', psm1: 'powershell', psd1: 'powershell', ini: 'ini', properties: 'properties', dockerfile: 'dockerfile', vb: 'vb', fs: 'fsharp', fsx: 'fsharp',
  clj: 'clojure', coffee: 'coffeescript', pug: 'jade', jade: 'jade', hbs: 'handlebars', handlebars: 'handlebars', cshtml: 'razor', jl: 'julia', m: 'objective-c', graphql: 'graphql', gql: 'graphql', diff: 'diff', patch: 'diff', log: 'log', txt: 'plaintext', scala: 'scala', ex: 'elixir', exs: 'elixir', proto: 'proto3', sol: 'sol', tf: 'hcl', wgsl: 'wgsl'
}
const NAMES: Record<string, string> = { dockerfile: 'dockerfile', makefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby', '.gitignore': 'ignore', '.babelrc': 'jsonc', 'tsconfig.json': 'jsonc', 'jsconfig.json': 'jsonc' }

/** Where Monaco has another name for what VS Code calls so. */
const MONACO_IDS: Record<string, string> = { javascriptreact: 'javascript', typescriptreact: 'typescript', shellscript: 'shell', jsonc: 'json', jade: 'pug', coffeescript: 'coffeescript', proto3: 'proto' }
export const toMonacoId = (id: string) => MONACO_IDS[id] ?? id
const FROM_MONACO: Record<string, string> = { shell: 'shellscript', pug: 'jade', proto: 'proto3' }
export const fromMonacoId = (id: string) => FROM_MONACO[id] ?? id

interface LanguagesState {
  /** Files whose language an extension has changed by hand. */
  chosen: Record<string, string>
  /** Changes when the languages known do. */
  version: number
  setLanguage: (path: string, language: string) => void
}
export const useLanguageStore = create<LanguagesState>(set => ({
  chosen: {}, version: 0,
  setLanguage: (path, language) => set(s => ({ chosen: { ...s.chosen, [path]: language }, version: s.version + 1 }))
}))

/** The extensions that aren't turned off, whether or not they run code. */
export const enabledExtensions = () => {
  const off = useSettingsStore.getState().disabledExtensions
  return useExtensionsStore.getState().installed.filter(e => !off.includes(e.id))
}

interface Maps { names: Record<string, string>; endings: Record<string, string>; patterns: { pattern: string; id: string }[] }
let maps: Maps | null = null
export function languageMaps(): Maps {
  if (maps) return maps
  maps = { names: {}, endings: {}, patterns: [] }
  for (const { contributes } of enabledExtensions()) for (const l of [contributes.languages ?? []].flat()) {
    if (typeof l?.id !== 'string') continue
    for (const e of [l.extensions ?? []].flat()) {
      const ending = String(e).toLowerCase().replace(/^\./, '')
      maps.endings[ending] = l.id
    }
    for (const n of [l.filenames ?? []].flat()) maps.names[String(n).toLowerCase()] = l.id
    for (const p of [l.filenamePatterns ?? []].flat()) maps.patterns.push({ pattern: String(p), id: l.id })
  }
  return maps
}
export function forgetLanguages() { maps = null; useLanguageStore.setState(s => ({ version: s.version + 1 })) }

/** VS Code's name for a file's language, or undefined if nobody here knows it. */
export function languageIdOf(path: string): string | undefined {
  const chosen = useLanguageStore.getState().chosen[path]
  if (chosen) return chosen
  const { names, endings, patterns } = languageMaps(), name = basename(path).toLowerCase()
  if (names[name]) return names[name]
  const byPattern = patterns.find(p => globMatches(p.pattern, p.pattern.includes('/') ? path.replace(/\\/g, '/') : name))
  if (byPattern) return byPattern.id
  if (NAMES[name]) return NAMES[name]
  // The longest ending wins: "blade.php" before "php".
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const ending = name.slice(dot + 1)
    if (endings[ending] ?? COMMON[ending]) return endings[ending] ?? COMMON[ending]
  }
  return undefined
}
