import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import type { CSSProperties } from 'react'
import type { Drawing } from './drawing'

/*
 * What a spreadsheet looks like. SheetJS gives the values, already formatted, and the sizes; but
 * not the fonts, fills, borders or drawings, which are read here from the file's own XML. Formats
 * without that XML (.xls, .xlsb, .ods) are shown with values and sizes only.
 */

export interface Edge { width: number; css: string }
export interface Look {
  css: CSSProperties
  right?: Edge; bottom?: Edge; left?: Edge; top?: Edge
  wrap?: boolean
  /** Font size in pixels. */
  size: number
}
export interface Cell { text: string; look?: Look; number: boolean }
export interface Merge { rows: number; cols: number }
export interface SheetView {
  name: string
  /** Visible rows and columns: their number in the file, and size in pixels. */
  rows: { index: number; size: number }[]
  cols: { index: number; size: number }[]
  more: boolean
  gridLines: boolean
  cell(row: number, col: number): Cell
  merges: Map<string, Merge>
  covered: Set<string>
  drawing?: () => Promise<Drawing | undefined>
}

const MAX_COLS = 1000
const all = (node: Document | Element | undefined | null, name: string) => node ? [...node.getElementsByTagNameNS('*', name)] : []
const kid = (node: Element | undefined | null, name: string) => node ? [...node.children].find(c => c.localName === name) : undefined
const num = (node: Element | undefined, name: string, or = 0) => { const v = node?.getAttribute(name); return v == null || v === '' || isNaN(+v) ? or : +v }
const on = (node: Element | undefined, name: string, or = false) => { const v = node?.getAttribute(name); return v == null ? or : v === '1' || v === 'true' }
const parse = (xml: string | undefined) => xml ? new DOMParser().parseFromString(xml, 'application/xml') : undefined
export const key = (row: number, col: number) => `${row},${col}`

/** Resolves a relationship's target against the part that has it. */
function resolvePath(part: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const out = part.split('/').slice(0, -1)
  for (const step of target.split('/')) { if (step === '..') out.pop(); else if (step !== '.') out.push(step) }
  return out.join('/')
}

// ── Colours ──────────────────────────────────────────────────────────────────

/** Excel's fixed palette, from index 8 on. */
const PALETTE = (
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 ' +
  '9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF ' +
  '00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 ' +
  '003366 339966 003300 333300 993300 993366 333399 333333').split(' ')

/** Lightens (up to 1) or darkens (down to -1) a colour, as Office does: by its lightness only. */
export function tinted(hex: string, tint: number) {
  if (!tint) return `#${hex}`
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
  return `hsl(${Math.round(h * 60)}, ${Math.round(s * 100)}%, ${Math.round(l * 1000) / 10}%)`
}

/** Only for measuring text. */
const pencil = document.createElement('canvas').getContext('2d')

class Styles {
  private theme: string[]
  private palette = PALETTE
  private cellLooks: Look[]
  /** Width of a digit in the workbook's font, in pixels: what columns are measured in. */
  digit = 7
  private diffs: Partial<Look>[]
  private tableStyles = new Map<string, Map<string, Partial<Look>>>()

  constructor(doc: Document | undefined, theme: Document | undefined) {
    const scheme = all(theme, 'clrScheme')[0]
    const colors = [...(scheme?.children ?? [])].map(c => c.firstElementChild?.getAttribute('lastClr') ?? c.firstElementChild?.getAttribute('val') ?? '000000')
    // The theme lists dark before light; cells count light first.
    this.theme = [colors[1] ?? 'FFFFFF', colors[0] ?? '000000', colors[3] ?? 'EEECE1', colors[2] ?? '1F497D', ...colors.slice(4)]
    const own = all(all(doc, 'indexedColors')[0], 'rgbColor').map(c => (c.getAttribute('rgb') ?? '').slice(-6))
    if (own.length > 8) this.palette = own.slice(8)

    const list = (name: string, item: string) => [...(all(doc, name)[0]?.children ?? [])].filter(c => c.localName === item)
    const fonts = list('fonts', 'font').map(f => this.font(f))
    if (pencil && fonts[0]) {
      pencil.font = `${fonts[0].size}px ${fonts[0].css.fontFamily ?? 'Calibri'}`
      this.digit = Math.max(4, Math.round(pencil.measureText('0').width))
    }
    const fills = list('fills', 'fill').map(f => this.fill(f))
    const borders = list('borders', 'border').map(b => this.border(b))
    this.cellLooks = list('cellXfs', 'xf').map(xf => {
      const font = fonts[num(xf, 'fontId')]
      const align = kid(xf, 'alignment')
      const css: CSSProperties = { ...font?.css, ...fills[num(xf, 'fillId')] }
      const h = align?.getAttribute('horizontal'), v = align?.getAttribute('vertical')
      if (h === 'left' || h === 'right' || h === 'justify') css.textAlign = h
      if (h === 'center' || h === 'centerContinuous' || h === 'distributed') css.textAlign = 'center'
      if (v === 'top') css.alignItems = 'flex-start'
      if (v === 'center') css.alignItems = 'center'
      if (num(align, 'indent')) css[h === 'right' ? 'paddingRight' : 'paddingLeft'] = num(align, 'indent') * 9 + 3
      return { css, wrap: on(align, 'wrapText'), size: font?.size ?? 15, ...borders[num(xf, 'borderId')] }
    })
    this.diffs = list('dxfs', 'dxf').map(d => {
      const font = kid(d, 'font'), fill = kid(d, 'fill'), border = kid(d, 'border')
      return { css: { ...(font && this.font(font).css), ...(fill && this.fill(fill, true)) }, ...(border && this.border(border)) }
    })
    for (const style of all(all(doc, 'tableStyles')[0], 'tableStyle')) {
      this.tableStyles.set(style.getAttribute('name') ?? '', new Map(all(style, 'tableStyleElement')
        .map(e => [e.getAttribute('type') ?? '', this.diffs[num(e, 'dxfId', -1)] ?? {}])))
    }
  }

  cell(index: number): Look | undefined { return this.cellLooks[index] }

  private color(node: Element | undefined): string | undefined {
    if (!node) return undefined
    const tint = num(node, 'tint'), rgb = node.getAttribute('rgb')
    if (rgb && /^[\da-f]{6,8}$/i.test(rgb)) return tinted(rgb.slice(-6), tint)
    if (node.hasAttribute('theme')) { const c = this.theme[num(node, 'theme')]; return c && tinted(c, tint) }
    const index = num(node, 'indexed', -1)
    if (index < 0 || index > 63) return undefined
    return tinted(this.palette[index < 8 ? index : index - 8] ?? '000000', tint)
  }

  private font(f: Element): { css: CSSProperties; size: number } {
    const css: CSSProperties = {}
    const flag = (name: string) => { const e = kid(f, name); return !!e && on(e, 'val', true) }
    const name = (kid(f, 'name') ?? kid(f, 'rFont'))?.getAttribute('val')
    const size = kid(f, 'sz') ? num(kid(f, 'sz'), 'val', 11) * 4 / 3 : 0
    if (name) css.fontFamily = `"${name.replace(/["\\;{}]/g, '')}", Calibri, Carlito, Arial, sans-serif`
    if (size) css.fontSize = size
    if (flag('b')) css.fontWeight = 700
    if (flag('i')) css.fontStyle = 'italic'
    const u = kid(f, 'u')
    const lines = [u && u.getAttribute('val') !== 'none' && 'underline', flag('strike') && 'line-through'].filter(Boolean)
    if (lines.length) css.textDecoration = lines.join(' ')
    const color = this.color(kid(f, 'color'))
    if (color) css.color = color
    return { css, size: size || 15 }
  }

  /** In the differential styles tables use, a plain fill is kept in the background colour. */
  private fill(f: Element, diff = false): CSSProperties {
    const gradient = kid(f, 'gradientFill'), pattern = kid(f, 'patternFill')
    if (gradient) {
      const stops = all(gradient, 'stop').map(s => `${this.color(kid(s, 'color')) ?? '#fff'} ${num(s, 'position') * 100}%`)
      return stops.length > 1 ? { background: `linear-gradient(${num(gradient, 'degree') + 90}deg, ${stops.join(', ')})` } : {}
    }
    const type = pattern?.getAttribute('patternType') ?? (diff ? 'solid' : 'none')
    if (!pattern || type === 'none') return {}
    const fg = this.color(kid(pattern, 'fgColor')), bg = this.color(kid(pattern, 'bgColor'))
    const color = type === 'solid' ? (diff ? bg ?? fg : fg) : bg ?? '#e8e8e8'
    return color ? { background: color } : {}
  }

  private border(b: Element): Pick<Look, 'left' | 'right' | 'top' | 'bottom'> {
    const edge = (...names: string[]): Edge | undefined => {
      const e = names.map(n => kid(b, n)).find(Boolean), style = e?.getAttribute('style')
      if (!style || style === 'none') return undefined
      const width = style === 'double' || style === 'thick' ? 3 : style.startsWith('medium') || style === 'slantDashDot' ? 2 : 1
      const line = style === 'double' ? 'double' : style === 'hair' || style === 'dotted' ? 'dotted' : /dash/i.test(style) ? 'dashed' : 'solid'
      return { width, css: `${width}px ${line} ${this.color(kid(e, 'color')) ?? '#000'}` }
    }
    return { left: edge('left', 'start'), right: edge('right', 'end'), top: edge('top'), bottom: edge('bottom') }
  }

  /** What a table's style gives each of its cells. The built-in ones aren't in the file. */
  table(table: Element) {
    const [from, to] = (table.getAttribute('ref') ?? 'A1').split(':').map(XLSX.utils.decode_cell)
    const end = to ?? from
    const info = kid(table, 'tableStyleInfo'), name = info?.getAttribute('name') ?? ''
    const header = num(table, 'headerRowCount', 1), totals = num(table, 'totalsRowCount')
    const parts = this.tableStyles.get(name) ?? this.builtIn(name)
    return (row: number, col: number): Partial<Look> | undefined => {
      if (!parts.size || row < from.r || row > end.r || col < from.c || col > end.c) return undefined
      const looks = [parts.get('wholeTable')]
      const isHeader = row < from.r + header, isTotal = row > end.r - totals
      if (!isHeader && !isTotal) {
        if (on(info, 'showColumnStripes')) looks.push(parts.get((col - from.c) % 2 ? 'secondColumnStripe' : 'firstColumnStripe'))
        if (on(info, 'showRowStripes')) looks.push(parts.get((row - from.r - header) % 2 ? 'secondRowStripe' : 'firstRowStripe'))
      }
      if (on(info, 'showLastColumn') && col === end.c) looks.push(parts.get('lastColumn'))
      if (on(info, 'showFirstColumn') && col === from.c) looks.push(parts.get('firstColumn'))
      if (isHeader) looks.push(parts.get('headerRow'))
      if (isTotal) looks.push(parts.get('totalRow'))
      return looks.reduce<Partial<Look>>((sum, l) => l ? { ...sum, ...drop(l), css: { ...sum.css, ...l.css } } : sum, {})
    }
  }

  private builtIn(name: string): Map<string, Partial<Look>> {
    const [, family, n] = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(name) ?? []
    if (!family) return new Map()
    const hue = (+n - 1) % 7, color = hue === 0 ? this.theme[1] : this.theme[3 + hue] ?? '4472C4'
    const pale = tinted(hue === 0 ? 'D9D9D9' : color, hue === 0 ? 0 : .8), line = { width: 1, css: `1px solid ${tinted(color, hue === 0 ? 0 : .4)}` }
    const bold = { fontWeight: 700 }
    if (family === 'Light' && (+n < 8 || +n > 14)) {
      return new Map<string, Partial<Look>>([
        ['wholeTable', +n > 14 ? { left: line, right: line, top: line, bottom: line } : {}],
        ['firstRowStripe', { css: { background: pale } }],
        ['headerRow', { css: bold, top: line, bottom: line }], ['totalRow', { css: bold, top: line, bottom: line }],
        ['firstColumn', { css: bold }], ['lastColumn', { css: bold }]
      ])
    }
    const full = family === 'Dark' || (family === 'Medium' && +n > 7)
    return new Map<string, Partial<Look>>([
      ['wholeTable', full ? { css: { background: pale } } : { top: line, bottom: line }],
      ['firstRowStripe', { css: { background: full ? tinted(color, .6) : pale } }],
      ['headerRow', { css: { ...bold, background: `#${color}`, color: '#fff' } }],
      ['totalRow', { css: bold, top: { width: 3, css: `3px double #${color}` } }],
      ['firstColumn', { css: bold }], ['lastColumn', { css: bold }]
    ])
  }
}

const drop = (l: Partial<Look>) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)) as Partial<Look>

// ── The workbook ─────────────────────────────────────────────────────────────

/** Slices with no names are numbered, as Excel does. The renderer leaves such a pie blank. */
function withCategories(xml: string) {
  if (!/<(?:\w+:)?(pie|doughnut|ofPie)/.test(xml)) return xml
  return xml.replace(/<((?:\w+:)?)ser>[\s\S]*?<\/\1ser>/g, (ser, c: string) => {
    if (ser.includes(`<${c}cat>`)) return ser
    const count = +(/ptCount val="(\d+)"/.exec(ser.slice(ser.indexOf(`<${c}val>`)))?.[1] ?? 0)
    const names = Array.from({ length: Math.min(count, 1000) }, (_, i) => `<${c}pt idx="${i}"><${c}v>${i + 1}</${c}v></${c}pt>`).join('')
    return ser.replace(`<${c}val>`, `<${c}cat><${c}strLit><${c}ptCount val="${count}"/>${names}</${c}strLit></${c}cat><${c}val>`)
  })
}

export async function openWorkbook(bytes: Uint8Array): Promise<{ name: string; load: () => Promise<SheetView> }[]> {
  const book = XLSX.read(bytes, { type: 'array', cellStyles: true, sheetStubs: true })
  // Every .xlsx is a zip; .xls isn't, and .ods and .xlsb have other things inside.
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b ? await JSZip.loadAsync(bytes) : undefined
  const read = async (path: string) => zip?.file(path)?.async('string')
  const relsOf = async (part: string) => {
    const at = part.lastIndexOf('/')
    return all(parse(await read(`${part.slice(0, at)}/_rels/${part.slice(at + 1)}.rels`)), 'Relationship').map(r => ({
      id: r.getAttribute('Id') ?? '', type: (r.getAttribute('Type') ?? '').split('/').pop()!,
      target: r.getAttribute('Target') ?? '', inside: r.getAttribute('TargetMode') !== 'External'
    }))
  }

  const workbook = parse(await read('xl/workbook.xml'))
  const parts = workbook ? await relsOf('xl/workbook.xml') : []
  const partOf = (type: string) => { const r = parts.find(p => p.type === type); return r && resolvePath('xl/workbook.xml', r.target) }
  const themeXml = await read(partOf('theme') ?? '') ?? ''
  const styles = workbook && new Styles(parse(await read(partOf('styles') ?? '')), parse(themeXml))
  const sheetParts = all(all(workbook, 'sheets')[0], 'sheet').map(s => {
    const id = [...s.attributes].find(a => a.localName === 'id' && a.name.includes(':'))?.value
    const r = parts.find(p => p.id === id)
    return { name: s.getAttribute('name') ?? '', path: r && resolvePath('xl/workbook.xml', r.target) }
  })

  return book.SheetNames
    .filter((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden)
    .map(name => ({ name, load: () => loadSheet(name) }))

  async function loadSheet(name: string): Promise<SheetView> {
    const sheet = book.Sheets[name] ?? {}
    const path = sheetParts.find(s => s.name === name)?.path
    const xml = path ? await read(path) ?? '' : ''
    const head = xml.slice(0, xml.search(/<(?:\w+:)?sheetData/) >>> 0)
    const tail = xml.slice(Math.max(0, xml.lastIndexOf('sheetData')))

    // Which style each cell has. Plain text search: a sheet can have a million cells.
    const cellStyle = new Map<string, number>(), rowStyle = new Map<number, number>()
    for (const [, tag, attrs] of xml.matchAll(/<(?:\w+:)?(c|row) ([^>]*)>/g)) {
      const s = / s="(\d+)"/.exec(` ${attrs}`), r = / r="(\w+)"/.exec(` ${attrs}`)
      if (!s || !r) continue
      if (tag === 'row') { rowStyle.set(+r[1] - 1, +s[1]); continue }
      const at = XLSX.utils.decode_cell(r[1])
      cellStyle.set(key(at.r, at.c), +s[1])
    }
    const colStyle: { from: number; to: number; style: number }[] = []
    for (const [, attrs] of head.matchAll(/<(?:\w+:)?col ([^>]*)>/g)) {
      const get = (n: string) => +(new RegExp(` ${n}="(\\d+)"`).exec(` ${attrs}`)?.[1] ?? 0)
      if (get('style')) colStyle.push({ from: get('min') - 1, to: get('max') - 1, style: get('style') })
    }

    const sheetRels = path ? await relsOf(path) : []
    const tables = (await Promise.all(sheetRels.filter(r => r.type === 'table').map(r => read(resolvePath(path!, r.target)))))
      .map(t => parse(t)?.documentElement).filter(t => !!t).map(t => styles!.table(t))
    const drawingId = /<(?:\w+:)?drawing [^>]*?:id="([^"]+)"/.exec(tail)?.[1]
    const drawingRel = sheetRels.find(r => r.id === drawingId && r.type === 'drawing')
    const drawingPath = drawingRel && resolvePath(path!, drawingRel.target)
    const drawingDoc = drawingPath ? parse(await read(drawingPath)) : undefined
    const anchors = drawingDoc ? [...drawingDoc.documentElement.children].filter(a => a.localName.endsWith('Anchor')) : []

    const looks = new Map<string, Look | undefined>()
    const lookOf = (row: number, col: number): Look | undefined => {
      const at = key(row, col)
      if (looks.has(at)) return looks.get(at)
      const index = cellStyle.get(at) ?? rowStyle.get(row) ?? colStyle.find(c => col >= c.from && col <= c.to)?.style ?? 0
      let look = styles?.cell(index)
      for (const table of tables) {
        const t = table(row, col)
        if (!t) continue
        // The cell's own style is above the table's, but its plain black text and font aren't a choice.
        const own = look && drop(look), base = styles?.cell(0)?.css
        const chosen = Object.fromEntries(Object.entries(look?.css ?? {}).filter(([k, v]) => v !== base?.[k as keyof CSSProperties]))
        look = { size: 15, ...drop(t), ...own, css: { ...base, ...t.css, ...chosen } } as Look
      }
      looks.set(at, look)
      return look
    }
    const cell = (row: number, col: number): Cell => {
      const c = sheet[XLSX.utils.encode_cell({ r: row, c: col })] as XLSX.CellObject | undefined
      const text = !c || c.t === 'z' ? '' : c.w ?? (c.v == null ? '' : String(c.v))
      return { text, look: lookOf(row, col), number: c?.t === 'n' || c?.t === 'd' }
    }

    // How far the sheet goes: up to the last thing worth seeing, not the last empty cell with a format.
    let lastRow = 0, lastCol = 0
    const reach = (r: number, c: number) => { lastRow = Math.max(lastRow, r); lastCol = Math.max(lastCol, c) }
    for (const at in sheet) if (at[0] !== '!' && (sheet[at] as XLSX.CellObject).t !== 'z') { const p = XLSX.utils.decode_cell(at); reach(p.r, p.c) }
    for (const [at, s] of cellStyle) {
      const look = styles?.cell(s)
      if (look && (look.css.background || look.bottom || look.right || look.top || look.left)) { const [r, c] = at.split(',').map(Number); reach(r, c) }
    }
    const merges = new Map<string, Merge>(), covered = new Set<string>()
    const ranges = (sheet['!merges'] ?? []).filter(m => m.s.r <= lastRow && m.s.c <= lastCol)
    for (const m of ranges) reach(Math.min(m.e.r, lastRow + 200), Math.min(m.e.c, lastCol + 50))
    const pos = (a: Element, end: 'from' | 'to') => {
      const p = kid(a, end)
      const n = (tag: string) => Number(p && kid(p, tag)?.textContent) || 0
      return p && { col: n('col'), row: n('row'), x: n('colOff') / 9525, y: n('rowOff') / 9525 }
    }
    for (const a of anchors) { const p = pos(a, 'to') ?? pos(a, 'from'); if (p) reach(p.row, p.col) }
    const more = lastCol >= MAX_COLS
    lastCol = Math.min(lastCol, MAX_COLS - 1)

    // Sizes. Rows without one are as tall as their text.
    const format = /<(?:\w+:)?sheetFormatPr ([^>]*)>/.exec(head)?.[1] ?? ''
    const attr = (n: string) => +(new RegExp(`${n}="([\\d.]+)"`).exec(format)?.[1] ?? 0)
    const rowPx = (attr('defaultRowHeight') || 15) * 4 / 3, digit = styles?.digit ?? 7
    const colPx = attr('defaultColWidth') ? Math.round(attr('defaultColWidth') * digit) : Math.ceil((8 * digit + 5) / 8) * 8
    const colInfo = sheet['!cols'] ?? [], rowInfo = sheet['!rows'] ?? []
    const cols: SheetView['cols'] = [], rows: SheetView['rows'] = []
    for (let c = 0; c <= lastCol; c++) {
      if (colInfo[c]?.hidden) continue
      // In digits of the workbook's font. The pixels SheetJS gives are a guess.
      const info = colInfo[c]
      const size = Math.round(info?.width ? info.width * digit : info?.wpx ?? colPx)
      if (size > 0) cols.push({ index: c, size })
    }
    for (const m of ranges) {
      const across = cols.filter(c => c.index >= m.s.c && c.index <= m.e.c)
      for (let r = m.s.r; r <= Math.min(m.e.r, lastRow); r++) for (const c of across) covered.add(key(r, c.index))
    }
    for (let r = 0; r <= lastRow; r++) {
      const info = rowInfo[r]
      if (info?.hidden) continue
      // In points: the pixels SheetJS gives for rows are the same number.
      let size = (info?.hpt ?? 0) * 4 / 3
      if (!size) {
        size = rowPx
        for (const c of cols) {
          const { text, look } = cell(r, c.index)
          if (!text || !look || covered.has(key(r, c.index))) continue
          let lines = 1
          if (look.wrap && pencil) {
            pencil.font = `${look.css.fontWeight ?? 400} ${look.size}px ${look.css.fontFamily ?? 'Calibri'}`
            lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(pencil.measureText(l).width / Math.max(8, c.size - 8))), 0)
          }
          size = Math.max(size, lines * look.size * 1.25 + 2)
        }
      }
      if (size > 0) rows.push({ index: r, size: Math.round(size) })
    }
    const shown = new Set(rows.map(r => r.index))
    for (const m of ranges) {
      const across = cols.filter(c => c.index >= m.s.c && c.index <= m.e.c)
      let count = 0, first = -1
      for (let r = m.s.r; r <= Math.min(m.e.r, lastRow); r++) if (shown.has(r)) { count++; if (first < 0) first = r }
      if (!count || !across.length) continue
      // When its first row or column is hidden, a merged cell starts at the first one shown.
      const at = key(first, across[0].index)
      covered.delete(at)
      merges.set(at, { rows: count, cols: across.length })
      if (first !== m.s.r || across[0].index !== m.s.c) sheet[XLSX.utils.encode_cell({ r: first, c: across[0].index })] = sheet[XLSX.utils.encode_cell(m.s)]
    }

    const before = (list: { index: number; size: number }[], index: number) => list.reduce((n, i) => i.index < index ? n + i.size : n, 0)
    const drawing = anchors.length === 0 ? undefined : async (): Promise<Drawing | undefined> => {
      const relations: Drawing['relations'] = [], charts = new Map<string, string>(), media = new Map<string, Uint8Array>()
      for (const r of await relsOf(drawingPath!)) {
        if (!r.inside) continue
        const from = resolvePath(drawingPath!, r.target), file = from.split('/').pop()!
        if (r.type === 'chart') { const x = await read(from); if (x) { charts.set(`ppt/charts/${file}`, withCategories(x)); relations.push({ ...r, target: `../charts/${file}` }) } }
        if (r.type === 'image') { const x = await zip!.file(from)?.async('uint8array'); if (x) { media.set(`ppt/media/${file}`, x); relations.push({ ...r, target: `../media/${file}` }) } }
      }
      const write = new XMLSerializer()
      let objects = '', width = 1, height = 1
      for (const a of anchors) {
        const object = [...a.children].find(c => ['sp', 'pic', 'graphicFrame', 'cxnSp', 'grpSp'].includes(c.localName))
        if (!object) continue
        const from = pos(a, 'from'), to = pos(a, 'to'), at = kid(a, 'pos'), ext = kid(a, 'ext')
        const x = from ? before(cols, from.col) + from.x : num(at, 'x') / 9525, y = from ? before(rows, from.row) + from.y : num(at, 'y') / 9525
        const w = to ? before(cols, to.col) + to.x - x : num(ext, 'cx') / 9525, h = to ? before(rows, to.row) + to.y - y : num(ext, 'cy') / 9525
        if (w <= 0 && h <= 0) continue
        // Where it goes is said by the cells, whatever the object itself says.
        const main = 'http://schemas.openxmlformats.org/drawingml/2006/main', props = kid(object, 'spPr') ?? kid(object, 'grpSpPr')
        const make = (parent: Element, name: string) => parent.insertBefore(drawingDoc!.createElementNS(main, `a:${name}`), parent.firstChild)
        const xfrm = kid(object, 'xfrm') ?? kid(props, 'xfrm') ?? (props && make(props, 'xfrm'))
        if (!xfrm) continue
        const size = kid(xfrm, 'ext') ?? make(xfrm, 'ext'), off = kid(xfrm, 'off') ?? make(xfrm, 'off')
        const emu = (n: number) => String(Math.round(Math.max(0, n) * 9525))
        off.setAttribute('x', emu(x)); off.setAttribute('y', emu(y))
        const turned = Math.round(num(xfrm, 'rot') / 5400000) % 2 !== 0
        if (turned) { off.setAttribute('x', emu(x + (w - h) / 2)); off.setAttribute('y', emu(y + (h - w) / 2)) }
        size.setAttribute('cx', emu(turned ? h : w)); size.setAttribute('cy', emu(turned ? w : h))
        width = Math.max(width, x + w + 2); height = Math.max(height, y + h + 2)
        // A chart with no background of its own is a white box in Excel.
        const chart = all(object, 'chart')[0], id = chart && [...chart.attributes].find(t => t.localName === 'id')?.value
        const xml = charts.get(`ppt/charts/${relations.find(r => r.id === id)?.target.split('/').pop()}`)
        if (xml && !/<(?:\w+:)?spPr/.test(xml.slice(xml.lastIndexOf('chart>')))) {
          objects += `<p:sp><p:nvSpPr><p:cNvPr id="${9000 + objects.length}" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:ln></p:spPr></p:sp>`
        }
        objects += write.serializeToString(object)
      }
      // The same objects a slide has, in another namespace.
      objects = objects
        .replace(/xmlns:(\w+)="http:\/\/[^"]*\/spreadsheetDrawing"/gi, '').replace(/<(\/?)xdr:/g, '<$1p:')
        .replace(/ macro="[^"]*"| textlink="[^"]*"| fPublished="[^"]*"/g, '')
      return objects ? { objects, charts, media, relations, theme: themeXml, width, height } : undefined
    }

    return {
      name, rows, cols, more, cell, merges, covered, drawing,
      gridLines: !/<(?:\w+:)?sheetView [^>]*showGridLines="(0|false)"/.test(head)
    }
  }
}
