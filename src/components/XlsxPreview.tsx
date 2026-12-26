import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import * as XLSX from 'xlsx'
import { base64ToBytes } from '@/utils/base64'
import { key, openWorkbook, type Edge, type SheetView } from '@/office/workbook'
import { useT } from '@/i18n/useT'

const HEAD_W = 46, HEAD_H = 22
const GRID = '1px solid #e1e1e1', NONE = '1px solid transparent'
const HEAD: CSSProperties = { background: '#f3f3f3', color: '#555', font: '11px Calibri, Carlito, Arial, sans-serif', textAlign: 'center', borderRight: '1px solid #cfcfcf', borderBottom: '1px solid #cfcfcf', padding: 0, position: 'sticky' }

const Row = memo(function Row({ sheet, at }: { sheet: SheetView; at: number }) {
  const { rows, cols, merges, covered, cell, gridLines } = sheet
  const row = rows[at]
  const wider = (a?: Edge, b?: Edge) => !a ? b : !b ? a : b.width > a.width ? b : a
  return (
    <tr style={{ height: row.size }}>
      <th style={{ ...HEAD, left: 0, zIndex: 2, height: row.size }}>{row.index + 1}</th>
      {cols.map((col, ci) => {
        const here = key(row.index, col.index)
        if (covered.has(here)) return null
        const { text, look, number } = cell(row.index, col.index)
        const span = merges.get(here) ?? { rows: 1, cols: 1 }
        const lastRow = rows[at + span.rows - 1] ?? row, lastCol = cols[ci + span.cols - 1] ?? col
        const corner = span.rows + span.cols > 2 ? cell(lastRow.index, lastCol.index).look : look
        const nextCol = cols[ci + span.cols], nextRow = rows[at + span.rows]
        // One line between two cells: the thicker of the one's end and the other's beginning.
        const right = nextCol && cell(row.index, nextCol.index), below = nextRow && cell(nextRow.index, col.index)
        const lineRight = wider(corner?.right, right?.look?.left), lineBelow = wider(corner?.bottom, below?.look?.top)
        const filled = !!look?.css.background
        const plain = (next?: { look?: { css: CSSProperties } }) => gridLines && !filled && !next?.look?.css.background ? GRID : NONE

        let width = 0, height = 0
        for (let i = 0; i < span.cols; i++) width += cols[ci + i]?.size ?? 0
        for (let i = 0; i < span.rows; i++) height += rows[at + i]?.size ?? 0
        // Text that doesn't fit goes on over the empty cells next to it.
        const align = look?.css.textAlign ?? (number ? 'right' : 'left')
        let room = width
        if (text && !number && !look?.wrap && align === 'left' && span.cols === 1) {
          for (let i = ci + 1; i < cols.length && room < 2000; i++) {
            if (covered.has(key(row.index, cols[i].index)) || cell(row.index, cols[i].index).text) break
            room += cols[i].size
          }
        }
        return (
          <td
            key={col.index}
            rowSpan={span.rows > 1 ? span.rows : undefined}
            colSpan={span.cols > 1 ? span.cols : undefined}
            style={{
              padding: 0, background: look?.css.background, position: room > width ? 'relative' : undefined,
              borderRight: lineRight?.css ?? plain(right), borderBottom: lineBelow?.css ?? plain(below)
            }}
          >
            {text && (
              <div style={{
                boxSizing: 'border-box', padding: '0 3px', alignItems: 'flex-end', ...look?.css, background: 'none',
                display: 'flex', width: room - 1, height: height - 1, overflow: 'hidden', lineHeight: 1.2,
                position: room > width ? 'absolute' : undefined, top: 0, left: 0
              }}>
                <span style={{ width: '100%', textAlign: align, whiteSpace: look?.wrap ? 'pre-wrap' : 'pre', overflowWrap: look?.wrap ? 'anywhere' : undefined }}>{text}</span>
              </div>
            )}
          </td>
        )
      })}
    </tr>
  )
})

function Sheet({ sheet }: { sheet: SheetView }) {
  // Rows are added as they are reached, so that a huge sheet opens at once.
  const step = Math.max(20, Math.floor(6000 / Math.max(1, sheet.cols.length)))
  const [count, setCount] = useState(step)
  const end = useRef<HTMLDivElement>(null)
  const over = useRef<HTMLDivElement>(null)
  const width = useMemo(() => sheet.cols.reduce((n, c) => n + c.size, HEAD_W), [sheet])

  useEffect(() => {
    if (!end.current || count >= sheet.rows.length) return
    const seen = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) setCount(n => n + step) }, { rootMargin: '1500px' })
    seen.observe(end.current)
    return () => seen.disconnect()
  }, [count, sheet, step])

  useEffect(() => {
    const el = over.current
    if (!el || !sheet.drawing) return
    let gone = false
    let clean = () => {}
    void Promise.all([sheet.drawing(), import('@/office/drawing')]).then(([drawing, { renderDrawing }]) => {
      if (gone || !drawing) return
      const handle = renderDrawing(drawing)
      const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
      shadow.replaceChildren(handle.element)
      clean = () => handle.dispose()
    }).catch(err => console.error('The drawings of the sheet could not be shown', err))
    return () => { gone = true; clean() }
  }, [sheet])

  return (
    <div style={{ position: 'relative', width, background: '#fff', color: '#000', font: '15px Calibri, Carlito, Arial, sans-serif', isolation: 'isolate' }}>
      <table style={{ tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: 0, width }}>
        <colgroup>
          <col style={{ width: HEAD_W }} />
          {sheet.cols.map(c => <col key={c.index} style={{ width: c.size }} />)}
        </colgroup>
        <thead>
          <tr style={{ height: HEAD_H }}>
            <th style={{ ...HEAD, top: 0, left: 0, zIndex: 4, height: HEAD_H }} />
            {sheet.cols.map((c, i) => (
              <th key={c.index} style={{ ...HEAD, top: 0, zIndex: 3 }}>
                {XLSX.utils.encode_col(c.index)}{sheet.more && i === sheet.cols.length - 1 ? '…' : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.slice(0, count).map((r, i) => <Row key={r.index} sheet={sheet} at={i} />)}
        </tbody>
      </table>
      <div ref={end} />
      <div style={{ position: 'absolute', top: HEAD_H, left: HEAD_W, right: 0, bottom: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 1 }}>
        <div ref={over} data-drawings />
      </div>
    </div>
  )
}

export default function XlsxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const [sheets, setSheets] = useState<Awaited<ReturnType<typeof openWorkbook>>>([])
  const [active, setActive] = useState(0)
  const [sheet, setSheet] = useState<SheetView>()
  const [error, setError] = useState('')
  const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err))

  useEffect(() => {
    let gone = false
    setError('')
    openWorkbook(base64ToBytes(base64))
      .then(list => { if (!gone) { setSheets(list); setActive(a => a < list.length ? a : 0) } })
      .catch(err => { if (!gone) fail(err) })
    return () => { gone = true }
  }, [base64])

  useEffect(() => {
    let gone = false
    sheets[active]?.load().then(s => { if (!gone) setSheet(s) }).catch(err => { if (!gone) fail(err) })
    return () => { gone = true }
  }, [sheets, active])

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
  if (sheets.length === 0) return null

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      <div data-preview="xlsx" className="flex-1 overflow-auto bg-white">
        {sheet && <Sheet key={`${sheet.name}:${base64.length}`} sheet={sheet} />}
      </div>
      {sheets.length > 1 && (
        <div className="flex gap-1 px-2 py-1.5 border-t border-border-color overflow-x-auto shrink-0">
          {sheets.map((s, i) => (
            <button
              key={s.name}
              onClick={() => setActive(i)}
              className={`px-2.5 py-1 rounded text-[11px] whitespace-nowrap transition-colors ${
                i === active ? 'bg-bg-tertiary text-fg-primary' : 'text-fg-secondary hover:text-fg-primary'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
