import { useEffect, useState } from 'react'
import { Plus, RotateCw, Trash2 } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { MCP_PRESETS, parseServers, setMcpServers, syncMcp, useMcpStore } from '@/ai/mcp'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'

const EXAMPLE = '{\n  "name": { "command": "npx", "args": ["-y", "package"] }\n}'
const DOTS = { ready: 'bg-success', starting: 'bg-accent-blue animate-pulse', error: 'bg-error', off: 'bg-fg-faint' }

/** The MCP servers whose tools the agent can use. */
export default function McpSettings() {
  const t = useT()
  const configs = useSettingsStore(s => s.mcpServers)
  const servers = useMcpStore(s => s.servers)
  const [adding, setAdding] = useState(false)
  const [json, setJson] = useState('')
  const [invalid, setInvalid] = useState(false)

  // Here is where one sees whether they work.
  useEffect(() => syncMcp(), [])

  function add() {
    const found = parseServers(json)
    if (!found) { setInvalid(true); return }
    setMcpServers({ ...configs, ...found })
    setJson('')
    setAdding(false)
  }

  function remove(name: string) {
    const { [name]: _, ...rest } = configs
    setMcpServers(rest)
  }

  return (
    <div data-section="mcp">
      <div className="flex items-center justify-between mb-2">
        <label className="text-xs text-fg-secondary uppercase tracking-wider">{t('mcp.title')}</label>
        <button onClick={() => { setAdding(!adding); setInvalid(false) }} title={t('mcp.add')} className="text-fg-muted hover:text-fg-primary transition-colors"><Plus size={14} /></button>
      </div>

      {Object.entries(configs).map(([name, config]) => {
        const state = config.disabled ? undefined : servers[name]
        const status = config.disabled ? 'off' : state?.status ?? 'starting'
        return (
          <div key={name} data-server={name} data-status={status} className="py-1.5">
            <div className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={!config.disabled} onChange={() => setMcpServers({ ...configs, [name]: { ...config, disabled: !config.disabled } })} title={t(config.disabled ? 'extensions.enable' : 'extensions.disable')} className="accent-[#007acc]" />
              <span className={`w-2 h-2 rounded-full shrink-0 ${DOTS[status]}`} />
              <span className="flex-1 min-w-0 truncate text-fg-primary" title={config.url ?? [config.command, ...config.args ?? []].join(' ')}>{name}</span>
              {status === 'ready' && <span className="text-[11px] text-fg-muted" title={state!.tools.map(tool => tool.name).join(', ')}>{state!.tools.length} {t('mcp.tools')}</span>}
              {status === 'starting' && <span className="text-[11px] text-fg-muted">{t('extensions.starting')}</span>}
              {status === 'error' && <button onClick={() => syncMcp(true)} title={t('lsp.retry')} className="text-fg-muted hover:text-fg-primary"><RotateCw size={12} /></button>}
              <button onClick={() => remove(name)} title={t('explorer.delete')} className="text-fg-muted hover:text-error"><Trash2 size={12} /></button>
            </div>
            {status === 'error' && <p className="mt-1 text-[11px] text-error break-words whitespace-pre-wrap max-h-24 overflow-y-auto select-text">{renderMessage(t, state!.error ?? '')}</p>}
          </div>
        )
      })}

      {adding && (
        <div className="space-y-2 mt-1">
          <div className="flex flex-wrap gap-1.5">
            {MCP_PRESETS.filter(p => !configs[p.name]).map(p => (
              <button key={p.name} onClick={() => { setMcpServers({ ...configs, [p.name]: p.config }); setAdding(false) }} className="px-2 py-1 rounded border border-border-color text-[11px] text-fg-secondary hover:border-accent-blue hover:text-fg-primary">{p.name}</button>
            ))}
          </div>
          <textarea
            value={json}
            onChange={e => { setJson(e.target.value); setInvalid(false) }}
            placeholder={EXAMPLE}
            rows={5}
            spellCheck={false}
            className="w-full bg-input-bg border border-border-color rounded px-2 py-1.5 text-[11px] font-mono text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none resize-y"
          />
          {invalid && <p className="text-[11px] text-error">{t('mcp.invalid')}</p>}
          <button onClick={add} disabled={!json.trim()} className="w-full py-1.5 rounded bg-accent-blue text-white text-xs hover:bg-accent-blue-hover disabled:opacity-40">{t('mcp.add')}</button>
        </div>
      )}
      <p className="mt-1.5 text-[11px] text-fg-muted">{t('mcp.about')}</p>
    </div>
  )
}
