import type { editor } from 'monaco-editor'
import type { ITheme } from '@xterm/xterm'
import type { Theme } from '@/types'
import { parseJsonc } from './json'
import { parsePlist } from './plist'

export interface TokenColor {
  scope?: string | string[]
  settings?: { foreground?: string; fontStyle?: string }
}

export interface ExtensionTheme {
  base: Theme
  colors: Record<string, string>
  tokenColors: TokenColor[]
}

/** A colour with all its digits (Monaco rejects "#fff"), or undefined if it isn't one. */
function hex(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return undefined
  return value.length > 5 ? value : '#' + [...value.slice(1)].map(c => c + c).join('')
}

/** A theme of TextMate's (.tmTheme): its first rule has the editor's own colours. */
function fromTextMate({ settings = [] }: { settings?: { scope?: string; settings?: Record<string, string> }[] }) {
  const own = settings.find(s => !s.scope)?.settings ?? {}
  const names: Record<string, string> = { background: 'editor.background', foreground: 'editor.foreground', caret: 'editorCursor.foreground', selection: 'editor.selectionBackground', lineHighlight: 'editor.lineHighlightBackground', invisibles: 'editorWhitespace.foreground' }
  return { colors: Object.fromEntries(Object.entries(names).filter(([k]) => own[k]).map(([k, name]) => [name, own[k]])), tokenColors: settings.filter(s => s.scope), include: undefined }
}

/** Reads a theme and the ones it is based on ("include"). */
export async function readTheme(id: string, path: string, base: Theme, depth = 0): Promise<ExtensionTheme> {
  const res = await window.codegravity.extRead(id, path)
  if (!res.success) throw new Error(res.error)
  const json = /^\s*</.test(res.content.replace(/^\uFEFF/, '')) ? fromTextMate(parsePlist(res.content)) : parseJsonc(res.content)
  // Some keep the code's colours in a file apart.
  if (typeof json.tokenColors === 'string') json.tokenColors = (await readTheme(id, path.replace(/[^/\\]*$/, '') + json.tokenColors, base, depth + 1)).tokenColors
  const parent = json.include && depth < 5
    ? await readTheme(id, path.replace(/[^/\\]*$/, '') + json.include, base, depth + 1)
    : { colors: {}, tokenColors: [] }
  const colors = Object.fromEntries(Object.entries(json.colors ?? {}).flatMap(([name, value]) => { const color = hex(value); return color ? [[name, color]] : [] }))
  return {
    base,
    colors: { ...parent.colors, ...colors },
    tokenColors: [...parent.tokenColors, ...(Array.isArray(json.tokenColors) ? json.tokenColors : [])]
  }
}

/** What Monaco calls each piece of code, and the names (TextMate scopes) that themes give colours to. */
const TOKENS: Record<string, string[]> = {
  comment: ['comment.line', 'comment'],
  string: ['string.quoted.double', 'string'],
  'string.escape': ['constant.character.escape'],
  'string.key.json': ['support.type.property-name.json', 'support.type.property-name', 'variable'],
  'string.value.json': ['string.quoted.double.json'],
  regexp: ['string.regexp'],
  number: ['constant.numeric', 'constant'],
  constant: ['constant.language', 'constant'],
  keyword: ['keyword.control', 'keyword', 'storage.type'],
  type: ['entity.name.type.class', 'support.type', 'storage.type'],
  'type.identifier': ['entity.name.type.class', 'support.class', 'support.type'],
  function: ['entity.name.function'],
  predefined: ['support.function', 'entity.name.function'],
  variable: ['variable.other', 'variable'],
  'variable.predefined': ['variable.language', 'variable'],
  namespace: ['entity.name.namespace', 'entity.name.type'],
  annotation: ['storage.type.annotation', 'meta.decorator', 'entity.name.function'],
  tag: ['entity.name.tag'],
  metatag: ['entity.name.tag'],
  'attribute.name': ['entity.other.attribute-name'],
  'attribute.value': ['string.quoted.double.html', 'string'],
  delimiter: ['punctuation'],
  operator: ['keyword.operator'],
  operators: ['keyword.operator'],
  // What language servers tell apart.
  class: ['entity.name.type.class', 'entity.name.type', 'support.class'], struct: ['entity.name.type.struct', 'entity.name.type'], enum: ['entity.name.type.enum', 'entity.name.type'], interface: ['entity.name.type.interface', 'entity.name.type'], typeParameter: ['entity.name.type.parameter', 'entity.name.type'],
  method: ['entity.name.function.member', 'entity.name.function'], macro: ['entity.name.function.preprocessor', 'entity.name.function'], decorator: ['entity.name.function.decorator', 'entity.name.function'], parameter: ['variable.parameter', 'variable'], property: ['variable.other.property', 'variable'], enumMember: ['variable.other.enummember', 'variable'],
  'variable.readonly': ['variable.other.constant', 'variable'], 'property.readonly': ['variable.other.constant.property', 'variable']
}

/** The style a theme gives to a scope: its most specific rule wins and, between equals, the last one. */
function styleOf(tokenColors: TokenColor[], scope: string) {
  let best: TokenColor['settings'], length = -1
  for (const { scope: scopes, settings } of tokenColors) {
    const list = Array.isArray(scopes) ? scopes : (scopes ?? '').split(',')
    for (const selector of list.map(s => s.trim())) {
      const matches = selector !== '' && (scope === selector || scope.startsWith(selector + '.'))
      if (matches && settings && selector.length >= length) { best = settings; length = selector.length }
    }
  }
  return best
}

export function toMonacoTheme(theme: ExtensionTheme): editor.IStandaloneThemeData {
  const rules: editor.ITokenThemeRule[] = []
  const add = (token: string, settings: TokenColor['settings']) => {
    if (settings) rules.push({ token, foreground: hex(settings.foreground)?.slice(1), fontStyle: settings.fontStyle?.replace(/\bnormal\b/, '') })
  }
  add('', theme.tokenColors.find(t => !t.scope)?.settings ?? { foreground: theme.colors['editor.foreground'] })
  for (const [token, scopes] of Object.entries(TOKENS)) {
    for (const scope of scopes) {
      const style = styleOf(theme.tokenColors, scope)
      if (style) { add(token, style); break }
    }
  }
  return { base: theme.base === 'dark' ? 'vs-dark' : 'vs', inherit: true, rules, colors: theme.colors }
}

const opaque = (color: string) => color.slice(0, 7)

/** 0 is black and 1 is white. */
function brightness(color: string): number {
  const [r, g, b] = opaque(color).slice(1).match(/../g)!.map(c => parseInt(c, 16) / 255)
  return 0.3 * r + 0.59 * g + 0.11 * b
}

/** The interface's own colours (styles/globals.css) taken from the theme. */
export function toCssVariables({ colors }: ExtensionTheme): Record<string, string> {
  const pick = (...names: string[]) => { const name = names.find(n => colors[n]); return name && opaque(colors[name]) }
  const bg = pick('editor.background')
  const fg = pick('editor.foreground', 'foreground')
  if (!bg || !fg) return {}
  const mix = (percent: number) => `color-mix(in srgb, ${fg} ${percent}%, ${bg})`
  const accent = pick('button.background', 'activityBarBadge.background', 'focusBorder', 'textLink.foreground')
  // The buttons' text is white.
  const button = accent && (brightness(accent) > 0.6 ? `color-mix(in srgb, ${accent} 55%, black)` : accent)
  const vars: Record<string, string | undefined> = {
    '--bg-primary': bg,
    '--bg-secondary': pick('sideBar.background', 'activityBar.background') ?? mix(4),
    '--bg-tertiary': mix(9),
    '--bg-selection': pick('list.activeSelectionBackground') ?? mix(20),
    '--fg-primary': fg,
    '--fg-secondary': mix(75),
    '--fg-muted': mix(55),
    '--fg-faint': mix(35),
    '--accent-blue': button,
    '--accent-blue-hover': button && `color-mix(in srgb, ${button} 85%, white)`,
    '--border': mix(16),
    '--border-hover': mix(28),
    '--input-bg': pick('input.background') ?? mix(12),
    '--error': pick('errorForeground', 'terminal.ansiRed'),
    '--success': pick('terminal.ansiGreen'),
    '--scrollbar-thumb': mix(28),
    '--scrollbar-thumb-hover': mix(42),
    '--statusbar-bg': pick('statusBar.background') ?? mix(12),
    '--statusbar-fg': pick('statusBar.foreground') ?? fg
  }
  return Object.fromEntries(Object.entries(vars).filter((v): v is [string, string] => !!v[1]))
}

export function toTerminalTheme({ colors }: ExtensionTheme, fallback: ITheme): ITheme {
  const theme: Record<string, unknown> = { ...fallback }
  for (const key of Object.keys(fallback)) {
    const name = key[0].toUpperCase() + key.slice(1)
    const color = colors[`terminal.ansi${name}`] ?? colors[`terminal.${key}`] ?? colors[`editor.${key}`]
    if (color) theme[key] = color
  }
  return theme
}
