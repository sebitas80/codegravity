import { useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import { useT } from '@/i18n/useT'

interface Sheet { name: string; rows: string[][] }

export default function XlsxPreview({ base64 }: { base64: string }) {
  const t = useT()
  const [sheets, setSheets] = useState<Sheet[]>([])
  const [active, setActive] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    setError('')
    try {
      const wb = XLSX.read(base64, { type: 'base64' })
      const parsed = wb.SheetNames.map(name => ({
        name,
        rows: (XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' }) as unknown[][])
          .map(row => row.map(cell => String(cell ?? '')))
      }))
      setSheets(parsed)
      setActive(0)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [base64])

  if (error) return <p className="p-6 text-xs text-error">{t('editor.previewFailed')}: {error}</p>
  if (sheets.length === 0) return null

  const sheet = sheets[active]
  const maxCols = Math.max(1, ...sheet.rows.map(r => r.length))

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      {sheets.length > 1 && (
        <div className="flex gap-1 px-2 py-1.5 border-b border-border-color overflow-x-auto shrink-0">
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
      <div className="flex-1 overflow-auto">
        <table className="border-collapse text-xs font-mono">
          <tbody>
            {sheet.rows.map((row, ri) => (
              <tr key={ri}>
                {Array.from({ length: maxCols }).map((_, ci) => (
                  <td key={ci} className="border border-border-color px-2 py-1 whitespace-nowrap text-fg-primary">
                    {row[ci] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
