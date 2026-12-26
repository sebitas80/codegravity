import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { saveConfig } from '@/services/ipc-client'
import { useT } from '@/i18n/useT'

const KINDS = ['read', 'write', 'run', 'mcp'] as const

/** Which things the agent asks about before doing them. */
export default function AgentPermissions() {
  const t = useT()
  const ask = useSettingsStore(s => s.agentAsk)
  const [open, setOpen] = useState(false)

  function toggle(kind: typeof KINDS[number]) {
    useSettingsStore.setState({ agentAsk: { ...ask, [kind]: !ask[kind] } })
    void saveConfig(useSettingsStore.getState().toConfig())
  }

  return (
    <div className="relative flex">
      <button onClick={() => setOpen(!open)} title={t('agent.permissions')} className="text-fg-muted hover:text-fg-primary transition-colors">
        <ShieldCheck size={13} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-20 w-56 bg-bg-secondary border border-border-color rounded shadow-xl p-3 space-y-2">
            <p className="text-xs font-medium text-fg-primary">{t('agent.permissions')}</p>
            {KINDS.map(kind => (
              <label key={kind} className="flex items-center gap-2 text-xs text-fg-primary cursor-pointer">
                <input type="checkbox" checked={ask[kind]} onChange={() => toggle(kind)} className="accent-[#007acc]" />
                {t(`agent.permission.${kind}`)}
              </label>
            ))}
            <p className="text-[11px] text-fg-muted">{t('agent.permissionsHint')}</p>
          </div>
        </>
      )}
    </div>
  )
}
