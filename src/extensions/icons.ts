import { parseJsonc } from './json'
import type { Theme } from '@/types'

/** An icon theme made for VS Code: what picture each file and folder gets. */

interface Definitions {
  file?: string; folder?: string; folderExpanded?: string
  fileExtensions?: Record<string, string>; fileNames?: Record<string, string>; languageIds?: Record<string, string>
  folderNames?: Record<string, string>; folderNamesExpanded?: Record<string, string>
}
interface Definition { iconPath?: string; fontCharacter?: string; fontColor?: string; fontId?: string }
export interface IconTheme extends Definitions {
  id: string
  /** The folder of the theme's file: its paths start there. */
  dir: string
  iconDefinitions: Record<string, Definition>
  font?: string
  light?: Definitions
}

const lower = (map?: Record<string, string>) => Object.fromEntries(Object.entries(map ?? {}).map(([name, icon]) => [name.toLowerCase(), icon]))
const tidy = (d: Definitions): Definitions => ({ ...d, fileExtensions: lower(d.fileExtensions), fileNames: lower(d.fileNames), folderNames: lower(d.folderNames), folderNamesExpanded: lower(d.folderNamesExpanded) })

export async function readIconTheme(id: string, path: string): Promise<IconTheme> {
  const res = await window.codegravity.extRead(id, path)
  if (!res.success) throw new Error(res.error)
  const json = parseJsonc(res.content), dir = path.replace(/[^/\\]*$/, '')
  const theme: IconTheme = { ...tidy(json), id, dir, iconDefinitions: json.iconDefinitions ?? {}, light: json.light && tidy(json.light) }
  const source = json.fonts?.[0]?.src?.[0]?.path
  if (typeof source === 'string') {
    const data = await window.codegravity.extIcon(id, dir + source)
    if (data) {
      theme.font = `icons-${id.replace(/\W/g, '-')}`
      document.fonts.add(await new FontFace(theme.font, `url("${data}")`).load())
    }
  }
  return theme
}

/** VS Code asks by language; here, by the ending of its files. */
const LANGUAGES: Record<string, string> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescriptreact', py: 'python', rs: 'rust', go: 'go', md: 'markdown', json: 'json', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp', php: 'php', rb: 'ruby', yml: 'yaml', yaml: 'yaml', sh: 'shellscript', ps1: 'powershell', bat: 'bat', sql: 'sql', xml: 'xml', vue: 'vue', swift: 'swift', kt: 'kotlin', lua: 'lua', txt: 'plaintext' }

function find(d: Definitions, name: string, folder: boolean, open: boolean): string | undefined {
  if (folder) return open ? d.folderNamesExpanded?.[name] ?? d.folderExpanded ?? d.folderNames?.[name] ?? d.folder : d.folderNames?.[name] ?? d.folder
  if (d.fileNames?.[name]) return d.fileNames[name]
  // "a.test.ts" is looked for as "test.ts" and then as "ts".
  const parts = name.split('.')
  for (let i = 1; i < parts.length; i++) { const icon = d.fileExtensions?.[parts.slice(i).join('.')]; if (icon) return icon }
  return d.languageIds?.[LANGUAGES[parts.at(-1)!]] ?? undefined
}

export function iconFor(theme: IconTheme, base: Theme, name: string, folder: boolean, open: boolean): Definition | undefined {
  const key = name.toLowerCase()
  const icon = (base === 'light' && theme.light && find(theme.light, key, folder, open)) || find(theme, key, folder, open)
    || (!folder ? (base === 'light' && theme.light?.file) || theme.file : undefined)
  return icon ? theme.iconDefinitions[icon] : undefined
}

const pictures = new Map<string, Promise<string | null>>()
/** The picture as a data address, read from disk only once. */
export function picture(theme: IconTheme, path: string): Promise<string | null> {
  const key = `${theme.id}|${theme.dir}${path}`
  return pictures.get(key) ?? pictures.set(key, window.codegravity.extIcon(theme.id, theme.dir + path)).get(key)!
}
/** After installing another version. */
export const forgetPictures = () => pictures.clear()
