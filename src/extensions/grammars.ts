import * as monaco from 'monaco-editor'
import { INITIAL, Registry, type IGrammar, type IRawGrammar, type IRawTheme, type StateStack } from 'vscode-textmate'
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma'
import wasmUrl from 'vscode-oniguruma/release/onig.wasm?url'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { parseJsonc } from './json'
import { enabledExtensions, forgetLanguages, toMonacoId } from './languageIds'
import { parsePlist } from './plist'
import { DEFAULT_COLORS } from './defaultColors'
import type { TokenColor } from './theme'

/** The languages that extensions add to the code editor, painted with their own rules (TextMate grammars, as in VS Code). */

const read = async (id: string, path: string) => { const res = await window.codegravity.extRead(id, path); if (!res.success) throw new Error(res.error); return res.content }

const pattern = (p: any) => typeof p === 'string' ? new RegExp(p) : p?.pattern ? new RegExp(p.pattern, p.flags?.replace(/[gy]/g, '')) : undefined
const pairs = (list: any) => Array.isArray(list) ? list.flatMap((p: any) => Array.isArray(p) ? [{ open: p[0], close: p[1] }] : p?.open ? [p] : []) : undefined
/** A language-configuration.json, with Monaco's names. A rule it can't read is left out. */
export function toLanguageConfiguration(raw: any): monaco.languages.LanguageConfiguration {
  const rule = (get: () => unknown) => { try { return get() as any } catch { return undefined } }
  const comment = raw.comments?.lineComment
  const actions: Record<string, number> = { none: 0, indent: 1, indentOutdent: 2, outdent: 3 }
  return Object.fromEntries(Object.entries({
    comments: raw.comments && { lineComment: comment?.comment ?? comment, blockComment: raw.comments.blockComment }, brackets: raw.brackets, autoCloseBefore: raw.autoCloseBefore,
    autoClosingPairs: pairs(raw.autoClosingPairs), surroundingPairs: pairs(raw.surroundingPairs), colorizedBracketPairs: raw.colorizedBracketPairs, wordPattern: rule(() => pattern(raw.wordPattern)),
    folding: raw.folding && { offSide: raw.folding.offSide, markers: rule(() => raw.folding.markers && { start: pattern(raw.folding.markers.start), end: pattern(raw.folding.markers.end) }) },
    indentationRules: rule(() => raw.indentationRules && Object.fromEntries(Object.entries(raw.indentationRules).map(([k, v]) => [k, pattern(v)]))),
    onEnterRules: rule(() => raw.onEnterRules?.map((r: any) => {
      const a = r.action ?? {}, indent = a.indentAction ?? actions[a.indent] ?? 0
      return { beforeText: pattern(r.beforeText), afterText: pattern(r.afterText), previousLineText: pattern(r.previousLineText), action: { indentAction: indent, appendText: a.appendText, removeText: a.removeText } }
    }))
  }).filter(([, v]) => v !== undefined && v !== null))
}

/** Rules for the languages that others are written inside of, for when no extension brings them. Loaded only if needed. */
const KNOWN: Record<string, () => Promise<{ default: unknown }>> = {
  'source.js': () => import('tm-grammars/grammars/javascript.json'), 'source.ts': () => import('tm-grammars/grammars/typescript.json'), 'source.tsx': () => import('tm-grammars/grammars/tsx.json'), 'source.js.jsx': () => import('tm-grammars/grammars/jsx.json'),
  'source.css': () => import('tm-grammars/grammars/css.json'), 'source.css.scss': () => import('tm-grammars/grammars/scss.json'), 'source.css.less': () => import('tm-grammars/grammars/less.json'), 'source.sass': () => import('tm-grammars/grammars/sass.json'), 'source.stylus': () => import('tm-grammars/grammars/stylus.json'),
  'text.html.basic': () => import('tm-grammars/grammars/html.json'), 'text.html.derivative': () => import('tm-grammars/grammars/html-derivative.json'), 'text.xml': () => import('tm-grammars/grammars/xml.json'), 'text.pug': () => import('tm-grammars/grammars/pug.json'), 'text.html.markdown': () => import('tm-grammars/grammars/markdown.json'),
  'source.json': () => import('tm-grammars/grammars/json.json'), 'source.json.comments': () => import('tm-grammars/grammars/jsonc.json'), 'source.yaml': () => import('tm-grammars/grammars/yaml.json'), 'source.toml': () => import('tm-grammars/grammars/toml.json'), 'source.graphql': () => import('tm-grammars/grammars/graphql.json'),
  'source.python': () => import('tm-grammars/grammars/python.json'), 'source.regexp.python': () => import('tm-grammars/grammars/regexp.json'), 'source.sql': () => import('tm-grammars/grammars/sql.json'), 'source.shell': () => import('tm-grammars/grammars/shellscript.json'), 'source.batchfile': () => import('tm-grammars/grammars/bat.json'), 'source.powershell': () => import('tm-grammars/grammars/powershell.json'),
  'source.coffee': () => import('tm-grammars/grammars/coffee.json'), 'source.java': () => import('tm-grammars/grammars/java.json'), 'source.ruby': () => import('tm-grammars/grammars/ruby.json'), 'source.lua': () => import('tm-grammars/grammars/lua.json'), 'source.php': () => import('tm-grammars/grammars/php.json'), 'source.c': () => import('tm-grammars/grammars/c.json'), 'source.cpp': () => import('tm-grammars/grammars/cpp.json'),
  'source.cs': () => import('tm-grammars/grammars/csharp.json'), 'source.go': () => import('tm-grammars/grammars/go.json'), 'source.rust': () => import('tm-grammars/grammars/rust.json'), 'source.diff': () => import('tm-grammars/grammars/diff.json'), 'source.dockerfile': () => import('tm-grammars/grammars/docker.json'), 'source.makefile': () => import('tm-grammars/grammars/make.json')
}

interface Contributed { extension: string; path: string; language?: string; scope: string; injectTo: string[]; embedded: Record<string, string>; kinds: Record<string, string> }
let grammars = new Map<string, Contributed>()
let registry: Registry | null = null
let colorMap: string[] = []
let starting: Promise<unknown> | undefined

async function getRegistry(): Promise<Registry> {
  await (starting ??= fetch(wasmUrl).then(r => r.arrayBuffer()).then(data => loadWASM(data)))
  return registry ??= new Registry({
    onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
    theme: rawTheme(),
    getInjections: scope => [...grammars.values()].filter(g => g.injectTo.some(s => scope === s || scope.startsWith(s + '.'))).map(g => g.scope),
    async loadGrammar(scope) {
      try {
        const own = grammars.get(scope)
        if (!own) return KNOWN[scope] ? (await KNOWN[scope]()).default as IRawGrammar : null
        const text = await read(own.extension, own.path)
        return (/^\s*[<]/.test(text) ? parsePlist(text) : parseJsonc(text)) as IRawGrammar
      } catch (err) { console.debug(scope, err); return null }
    }
  })
}

function tokenColors(): TokenColor[] {
  const { theme } = useExtensionsStore.getState(), light = useSettingsStore.getState().theme === 'light'
  if (theme) return [{ settings: { foreground: theme.colors['editor.foreground'] ?? (light ? '#000000' : '#d4d4d4') } }, ...theme.tokenColors]
  return DEFAULT_COLORS[light ? 'light' : 'dark']
}
const rawTheme = (): IRawTheme => ({ name: 'app', settings: tokenColors().filter(t => t?.settings) as IRawTheme['settings'] })

/** Monaco's themes only know names, so each colour and style in use has one of its own. */
export function grammarRules(): monaco.editor.ITokenThemeRule[] {
  return colorMap.flatMap((color, i) => !color ? [] : Array.from({ length: 16 }, (_, style) => ({
    token: `tm-${i}-${style}`, foreground: color.slice(1), fontStyle: [style & 1 && 'italic', style & 2 && 'bold', style & 4 && 'underline', style & 8 && 'strikethrough'].filter(Boolean).join(' ')
  })))
}

class State implements monaco.languages.IState {
  constructor(readonly stack: StateStack) {}
  clone() { return new State(this.stack) }
  equals(other: monaco.languages.IState) { return other instanceof State && (other === this || other.stack.equals(this.stack)) }
}
const KIND = ['', '.comment', '.string', '.regexp']
function provider(grammar: IGrammar): monaco.languages.TokensProvider {
  return {
    getInitialState: () => new State(INITIAL),
    tokenize(line, state) {
      // Lines this long are data, and would freeze the window.
      if (line.length > 20000) return { tokens: [{ startIndex: 0, scopes: '' }], endState: state }
      const { tokens, ruleStack } = grammar.tokenizeLine2(line, (state as State).stack, 500), found: monaco.languages.IToken[] = []
      for (let i = 0; i < tokens.length; i += 2) {
        const meta = tokens[i + 1]
        found.push({ startIndex: tokens[i], scopes: `tm-${meta >>> 15 & 511}-${meta >>> 11 & 15}${KIND[meta >>> 8 & 3]}` })
      }
      return { tokens: found, endState: new State(ruleStack) }
    }
  }
}

let registered: monaco.IDisposable[] = []
let loaded: { language: string; grammar: IGrammar }[] = []
let painted: monaco.IDisposable[] = []
let round = 0
/** Called when a set of colours changes, so that the theme includes them. */
let repaint = () => {}
export const onRepaint = (run: () => void) => { repaint = run }

function paint() {
  if (!registry) return
  registry.setTheme(rawTheme())
  colorMap = registry.getColorMap()
  repaint()
  painted.forEach(d => d.dispose())
  painted = loaded.map(({ language, grammar }) => monaco.languages.setTokensProvider(language, provider(grammar)))
}

async function load() {
  const mine = ++round, extensions = enabledExtensions()
  registered.forEach(d => d.dispose())
  registered = []
  const found = new Map<string, Contributed>()
  for (const { id, contributes } of extensions) for (const g of [contributes.grammars ?? []].flat()) {
    if (typeof g?.scopeName !== 'string' || typeof g.path !== 'string') continue
    found.set(g.scopeName, { extension: id, path: g.path, language: g.language, scope: g.scopeName, injectTo: [g.injectTo ?? []].flat(), embedded: g.embeddedLanguages ?? {}, kinds: g.tokenTypes ?? {} })
  }
  const known = new Set(monaco.languages.getLanguages().map(l => l.id))
  for (const { id, contributes } of extensions) for (const l of [contributes.languages ?? []].flat()) {
    if (typeof l?.id !== 'string') continue
    const name = toMonacoId(l.id)
    if (!known.has(name)) { monaco.languages.register({ id: name, aliases: l.aliases }); known.add(name); added.add(name) }
    // Those that Monaco already has come with their own rules for brackets and indentation.
    if (added.has(name) && typeof l.configuration === 'string') void read(id, l.configuration).then(text => { if (mine === round) registered.push(monaco.languages.setLanguageConfiguration(name, toLanguageConfiguration(parseJsonc(text)))) }).catch(err => console.debug(name, err))
  }
  forgetLanguages()
  const same = JSON.stringify([...found]) === JSON.stringify([...grammars])
  grammars = found
  loadSchemas()
  if (same) return
  registry?.dispose()
  registry = null
  const wanted = [...found.values()].filter(g => g.language)
  // Without any, Monaco goes back to painting its own languages by itself.
  if (!wanted.length) { loaded = []; painted.forEach(d => d.dispose()); painted = []; colorMap = []; repaint(); return }
  const source = await getRegistry()
  const next: typeof loaded = []
  const ids = new Map([...known].map((id, i) => [id, i + 1]))
  for (const g of wanted) {
    const kinds = Object.fromEntries(Object.entries(g.kinds).map(([scope, kind]) => [scope, Math.max(0, ['other', 'comment', 'string', 'regex'].indexOf(kind))]))
    const grammar = await source.loadGrammarWithConfiguration(g.scope, ids.get(toMonacoId(g.language!)) ?? 1, { tokenTypes: kinds }).catch(err => { console.debug(g.scope, err); return null })
    if (mine !== round) return
    if (grammar) next.push({ language: toMonacoId(g.language!), grammar })
  }
  loaded = next
  paint()
}
const added = new Set<string>()

/** Which shape some JSON files must have. */
function loadSchemas() {
  const mine = round, json = monaco.json.jsonDefaults, all = enabledExtensions().flatMap(e => [e.contributes.jsonValidation ?? []].flat().map((v: any) => ({ id: e.id, match: [v?.fileMatch ?? []].flat() as string[], url: String(v?.url ?? '') }))).filter(v => v.url && v.match.length)
  void Promise.all(all.map(async v => {
    const fileMatch = v.match.map(m => m.startsWith('/') ? `*${m}` : m)
    if (/^https:/.test(v.url)) return { uri: v.url, fileMatch }
    try { return { uri: `extension://${v.id}/${v.url.replace(/^\.\//, '')}`, fileMatch, schema: parseJsonc(await read(v.id, v.url)) } } catch { return null }
  })).then(list => {
    const schemas = list.filter(s => s !== null)
    if (mine === round && (schemas.length || json.diagnosticsOptions.schemas?.length)) json.setDiagnosticsOptions({ ...json.diagnosticsOptions, validate: true, enableSchemaRequest: true, allowComments: true, schemas })
  })
}

let started = false
/** Called once, when the code editor loads. */
export function startGrammars() {
  if (started) return
  started = true
  useExtensionsStore.subscribe((s, before) => { if (s.installed !== before.installed) void load(); if (s.theme !== before.theme) paint() })
  useSettingsStore.subscribe((s, before) => { if (s.disabledExtensions !== before.disabledExtensions) void load(); if (s.theme !== before.theme) paint() })
  void load()
}
