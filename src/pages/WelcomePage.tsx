import { useEffect, useState } from 'react'
import { ChevronDown, Check, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useSettingsStore } from '@/stores/settingsStore'
import { useModelsStore, workingModels } from '@/stores/modelsStore'
import { saveConfig, selectFolder } from '@/services/ipc-client'
import { useT } from '@/i18n/useT'
import { PROVIDERS, getProvider, isProviderConfigured } from '@/ai/providers'
import ProviderIcon from '@/components/ProviderIcon'
import StarfieldBackground from '@/components/StarfieldBackground'
import type { LLMProvider } from '@/types'

function ConfiguredMark({ configured }: { configured: boolean }) {
  return configured
    ? <Check size={11} className="text-green-500/80 shrink-0" />
    : <X size={11} className="text-red-400/70 shrink-0" />
}

function ProviderDropdown({ value, onChange }: { value: LLMProvider; onChange: (v: LLMProvider) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const apiKeys = useSettingsStore(s => s.apiKeys)
  const modelStatus = useSettingsStore(s => s.modelStatus)
  const selected = getProvider(value)
  const isConfigured = (id: LLMProvider) => id === 'working' || id === 'codegravity' ? workingModels(modelStatus).length > 0 : isProviderConfigured(id, apiKeys)
  const labelFor = (p: typeof PROVIDERS[number]) => p.id === 'working' ? t('settings.workingModelsLabel') : p.label

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2 rounded border border-border-color bg-input-bg text-sm text-fg-primary hover:border-border-hover transition-colors"
      >
        <span className="flex items-center gap-2">
          <ProviderIcon provider={value} size={15} />
          {labelFor(selected)}
          <ConfiguredMark configured={isConfigured(value)} />
        </span>
        <ChevronDown size={14} className={`text-fg-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-bg-secondary border border-border-color rounded shadow-xl py-1 max-h-56 overflow-y-auto">
            {PROVIDERS.map(p => (
              <button
                key={p.id}
                onClick={() => { onChange(p.id); setOpen(false) }}
                className="w-full flex items-center justify-between px-3 py-1.5 text-xs text-fg-primary hover:bg-bg-selection transition-colors"
              >
                <span className="flex items-center gap-2">
                  <ProviderIcon provider={p.id} size={14} />
                  {labelFor(p)}
                  <ConfiguredMark configured={isConfigured(p.id)} />
                </span>
                {p.id === value && <Check size={12} className="text-accent-blue" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export default function WelcomePage() {
  const navigate = useNavigate()
  const store = useSettingsStore()
  const t = useT()

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<{ type: 'idle' | 'loading' | 'error' | 'success'; msg: string }>({
    type: 'idle', msg: ''
  })

  // Brings the provider's current models, so the one preselected is its newest.
  useEffect(() => { void useModelsStore.getState().refresh(store.provider, 60_000) }, [store.provider])

  function validate(): boolean {
    const errs: Record<string, string> = {}
    if (!store.username.trim()) errs.username = t('welcome.usernameRequired')
    if (!store.workspacePath.trim()) errs.workspacePath = t('welcome.workspaceRequired')
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  async function handleSelectFolder() {
    try {
      const path = await selectFolder()
      if (path) store.setWorkspacePath(path)
    } catch {
      setStatus({ type: 'error', msg: t('welcome.folderPickerError') })
    }
  }

  async function handleContinue() {
    if (!validate()) return

    setStatus({ type: 'loading', msg: t('welcome.savingConfig') })

    try {
      const config = store.toConfig()
      const result = await saveConfig(config)
      if (result.success) {
        store.loadFromConfig(config)
        setStatus({ type: 'success', msg: t('welcome.savedOpening') })
        setTimeout(() => navigate('/editor'), 600)
      } else {
        setStatus({ type: 'error', msg: result.error ?? t('welcome.saveFailed') })
      }
    } catch (err) {
      setStatus({ type: 'error', msg: String(err) })
    }
  }

  const currentProvider = getProvider(store.provider)

  return (
    <div className="relative flex flex-col h-full bg-bg-primary text-fg-primary overflow-hidden">
      <StarfieldBackground />

      {/* Titlebar */}
      <div className="relative z-10 drag-region flex items-center justify-between px-4 h-8 bg-bg-secondary border-b border-border-color shrink-0">
        <span className="flex items-center gap-2 text-xs text-fg-secondary font-mono no-drag">
          <img src={`${import.meta.env.BASE_URL}icon.png`} alt="" className="w-5 h-5 rounded-sm" />
          CodeGravity
        </span>
        <div className="no-drag flex gap-2">
          <button
            onClick={() => window.codegravity?.minimizeWindow()}
            className="w-3 h-3 rounded-full bg-[#ffbd44] hover:bg-yellow-300 transition-colors"
          />
          <button
            onClick={() => window.codegravity?.maximizeWindow()}
            className="w-3 h-3 rounded-full bg-[#00ca4e] hover:bg-green-400 transition-colors"
          />
          <button
            onClick={() => window.codegravity?.closeWindow()}
            className="w-3 h-3 rounded-full bg-[#ff605c] hover:bg-red-400 transition-colors"
          />
        </div>
      </div>

      {/* Main content */}
      <div className="relative z-10 flex-1 flex items-center justify-center p-8 overflow-auto">
        <div className="w-full max-w-md">
          {/* Logo / Header */}
          <div className="text-center mb-10">
            <img src={`${import.meta.env.BASE_URL}icon.png`} alt="CodeGravity" className="inline-block w-24 h-24 mb-4 drop-shadow-lg" />
            <h1 className="text-2xl font-semibold tracking-wide text-fg-primary">
              CodeGravity
            </h1>
          </div>

          {/* Form card */}
          <div className="bg-bg-secondary border border-border-color rounded-lg p-6 space-y-5">

            {/* Username */}
            <div>
              <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-1.5">
                {t('welcome.username')}
              </label>
              <input
                type="text"
                value={store.username}
                onChange={e => {
                  store.setUsername(e.target.value)
                  if (errors.username) setErrors(p => ({ ...p, username: '' }))
                }}
                placeholder={t('welcome.usernamePlaceholder')}
                className={`w-full bg-input-bg border rounded px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent-blue transition-colors ${
                  errors.username ? 'border-error' : 'border-border-color'
                }`}
              />
              {errors.username && (
                <p className="text-error text-xs mt-1">{errors.username}</p>
              )}
            </div>

            {/* Workspace */}
            <div>
              <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-1.5">
                {t('welcome.workspaceFolder')}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={store.workspacePath}
                  placeholder={t('welcome.noFolderSelected')}
                  className={`flex-1 bg-input-bg border rounded px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted cursor-default ${
                    errors.workspacePath ? 'border-error' : 'border-border-color'
                  }`}
                />
                <button
                  onClick={handleSelectFolder}
                  className="px-3 py-2 bg-input-bg border border-border-color rounded text-sm text-fg-primary hover:bg-bg-tertiary hover:border-accent-blue transition-colors whitespace-nowrap"
                >
                  {t('welcome.browse')}
                </button>
              </div>
              {errors.workspacePath && (
                <p className="text-error text-xs mt-1">{errors.workspacePath}</p>
              )}
            </div>

            {/* LLM Provider */}
            <div>
              <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">
                {t('welcome.llmProvider')}
              </label>
              <ProviderDropdown value={store.provider} onChange={store.setProvider} />
            </div>

            {/* API Key / Ollama models folder */}
            {currentProvider.credential === 'none' ? (
              <p className="text-xs text-fg-muted">
                {store.provider === 'codegravity' ? t('settings.arenaHint') : t('settings.workingModelsHint')}
              </p>
            ) : (
              <div>
                <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-1.5">
                  {t(currentProvider.apiKeyLabelKey!)}
                </label>
                {currentProvider.credential === 'folder' ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={store.apiKeys[store.provider] ?? ''}
                      placeholder={currentProvider.apiKeyPlaceholder}
                      className="flex-1 bg-input-bg border border-border-color rounded px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted cursor-default font-mono"
                    />
                    <button
                      onClick={async () => {
                        try {
                          const path = await selectFolder()
                          if (path) store.setApiKey(path)
                        } catch {
                          setStatus({ type: 'error', msg: t('welcome.folderPickerError') })
                        }
                      }}
                      className="px-3 py-2 bg-input-bg border border-border-color rounded text-sm text-fg-primary hover:bg-bg-tertiary hover:border-accent-blue transition-colors whitespace-nowrap"
                    >
                      {t('welcome.browse')}
                    </button>
                  </div>
                ) : (
                  <input
                    type="password"
                    value={store.apiKeys[store.provider] ?? ''}
                    onChange={e => {
                      store.setApiKey(e.target.value)
                      if (errors.apiKey) setErrors(p => ({ ...p, apiKey: '' }))
                    }}
                    placeholder={currentProvider.apiKeyPlaceholder}
                    className={`w-full bg-input-bg border rounded px-3 py-2 text-sm text-fg-primary placeholder:text-fg-muted focus:border-accent-blue transition-colors font-mono ${
                      errors.apiKey ? 'border-error' : 'border-border-color'
                    }`}
                  />
                )}
                {errors.apiKey && (
                  <p className="text-error text-xs mt-1">{errors.apiKey}</p>
                )}
              </div>
            )}

          </div>

          {/* Status message */}
          <div className="mt-3 h-5 text-center">
            {status.type === 'error' && (
              <p className="text-error text-xs">{status.msg}</p>
            )}
            {status.type === 'success' && (
              <p className="text-success text-xs">{status.msg}</p>
            )}
            {status.type === 'loading' && (
              <p className="text-fg-secondary text-xs animate-pulse">{status.msg}</p>
            )}
          </div>

          {/* Buttons */}
          <div className="flex gap-3 mt-4">
            <button
              onClick={() => {
                useSettingsStore.setState({ username: '', workspacePath: '', apiKeys: {} })
                store.setProvider('claude')
                setErrors({})
                setStatus({ type: 'idle', msg: '' })
              }}
              className="flex-1 py-2.5 bg-bg-secondary border border-border-color rounded text-sm text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary transition-colors"
            >
              ← {t('welcome.reset')}
            </button>
            <button
              onClick={handleContinue}
              disabled={status.type === 'loading'}
              className="flex-[2] py-2.5 bg-accent-blue rounded text-sm text-white font-medium hover:bg-accent-blue-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {status.type === 'loading' ? t('welcome.saving') : t('welcome.continue')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
