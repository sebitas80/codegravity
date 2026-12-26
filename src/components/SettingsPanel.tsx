import { useEffect, useState, type ReactNode } from 'react'
import { X, Moon, Sun, ChevronDown, Check, Eye, EyeOff, BrushCleaning, LogOut, Download, Upload } from 'lucide-react'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore, getDisplayModelStatus } from '@/stores/settingsStore'
import { useModelsStore, modelsFor, workingModels } from '@/stores/modelsStore'
import { saveConfig, selectFolder, clearConfig, exportApiKeys, importApiKeys } from '@/services/ipc-client'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { LOCALES } from '@/i18n/locales'
import { PROVIDERS, getProvider, isProviderConfigured, TIERED_PROVIDERS, decodeWorkingModel } from '@/ai/providers'
import { ARENA_MAX_MODELS, isModelPending, markPending, recordModelResult, useAgentStore } from '@/stores/agentStore'
import { chat, formatMoney, formatTokens, NOTHING, thisMonth } from '@/ai/chat'
import ModelStatusDot from './ModelStatusDot'
import McpSettings from './McpSettings'
import { syncMcp } from '@/ai/mcp'
import ProviderIcon from './ProviderIcon'
import Dialog from './Dialog'
import type { LLMProvider, Theme, Language, ApiKeysExportFile } from '@/types'

const TEST_TIMEOUT_MS = 45_000

const LANGUAGES = (Object.keys(LOCALES) as Language[]).map(id => ({ id, label: LOCALES[id].label }))

function ConfiguredMark({ configured }: { configured: boolean }) {
  return configured
    ? <Check size={11} className="text-green-500/80 shrink-0" />
    : <X size={11} className="text-red-400/70 shrink-0" />
}

function DropdownField<T extends string>({
  label, options, value, onChange, mark, icon
}: {
  label: string
  options: { id: T; label: string }[]
  value: T
  onChange: (v: T) => void
  /** Optional discreet configured-state mark (check/cross) rendered after each option's label. */
  mark?: (id: T) => boolean
  /** Optional icon rendered before each option's label (e.g. a model health dot). */
  icon?: (id: T) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find(o => o.id === value) ?? options[0]

  return (
    <div>
      <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{label}</label>
      <div className="relative">
        <button
          onClick={() => setOpen(o => !o)}
          className="w-full flex items-center justify-between px-3 py-2 rounded border border-border-color bg-input-bg text-xs text-fg-primary hover:border-border-hover transition-colors"
        >
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            {icon?.(value)}
            {selected?.label ?? value}
            {mark && <ConfiguredMark configured={mark(value)} />}
          </span>
          <ChevronDown size={13} className={`text-fg-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>

        {open && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
            <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-bg-secondary border border-border-color rounded shadow-xl py-1 max-h-56 overflow-y-auto">
              {options.map(o => (
                <button
                  key={o.id}
                  onClick={() => { onChange(o.id); setOpen(false) }}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-xs text-fg-primary hover:bg-bg-selection transition-colors"
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    {icon?.(o.id)}
                    {o.label}
                    {mark && <ConfiguredMark configured={mark(o.id)} />}
                  </span>
                  {o.id === value && <Check size={12} className="text-accent-blue shrink-0" />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** What was spent this month, and the most it may be. */
function SpendingSettings() {
  const t = useT()
  const language = useSettingsStore(s => s.language)
  const month = useSettingsStore(s => s.spending[thisMonth()]) ?? NOTHING
  const limit = useSettingsStore(s => s.spendingLimit)
  const [text, setText] = useState(limit > 0 ? String(limit) : '')

  function save() {
    const typed = Number(text.replace(',', '.'))
    const spendingLimit = Number.isFinite(typed) && typed > 0 ? typed : 0
    setText(spendingLimit > 0 ? String(spendingLimit) : '')
    useSettingsStore.setState({ spendingLimit })
    void saveConfig(useSettingsStore.getState().toConfig())
  }

  return (
    <div>
      <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('spending.title')}</label>
      <p className="text-xs text-fg-primary mb-2">{t('spending.month')}: {formatMoney(month.cost)} · {formatTokens(month.tokens, language)} tokens</p>
      <label className="flex items-center justify-between gap-2 text-xs text-fg-primary">
        {t('spending.limit')}
        <input
          type="text"
          inputMode="decimal"
          value={text}
          onChange={e => setText(e.target.value)}
          onBlur={save}
          placeholder={t('spending.noLimit')}
          className="w-32 bg-input-bg border border-border-color rounded px-3 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue"
        />
      </label>
      <p className="mt-1.5 text-[11px] text-fg-muted">{t('spending.about')}</p>
    </div>
  )
}

export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [confirmLogout, setConfirmLogout] = useState(false)
  const theme       = useSettingsStore(s => s.theme)
  const setTheme    = useSettingsStore(s => s.setTheme)
  const provider    = useSettingsStore(s => s.provider)
  const setProvider = useSettingsStore(s => s.setProvider)
  const model       = useSettingsStore(s => s.model)
  const setModel    = useSettingsStore(s => s.setModel)
  const apiKeys     = useSettingsStore(s => s.apiKeys)
  const setApiKey   = useSettingsStore(s => s.setApiKey)
  const clearApiKey = useSettingsStore(s => s.clearApiKey)
  const paidTier    = useSettingsStore(s => s.paidTier)
  const setPaidTier = useSettingsStore(s => s.setPaidTier)
  const modelStatus = useSettingsStore(s => s.modelStatus)
  const clearAllModelStatus = useSettingsStore(s => s.clearAllModelStatus)
  const pendingModels = useAgentStore(s => s.pendingModels)
  const language    = useSettingsStore(s => s.language)
  const setLanguage = useSettingsStore(s => s.setLanguage)
  const nickname    = useSettingsStore(s => s.nickname)
  const setNickname = useSettingsStore(s => s.setNickname)
  const autoUpdate  = useSettingsStore(s => s.autoUpdate)

  const liveModels   = useModelsStore(s => s.byProvider)
  const refreshModels = useModelsStore(s => s.refresh)
  const listErrors    = useModelsStore(s => s.errors)

  const [revealKey, setRevealKey] = useState(false)
  const [testing, setTesting] = useState<{ index: number; total: number } | null>(null)
  const [ioStatus, setIoStatus] = useState<string | null>(null)

  const currentProvider = getProvider(provider)
  const apiKey = apiKeys[provider] ?? ''
  const isFolderCredential = currentProvider.credential === 'folder'
  const hasNoCredential = currentProvider.credential === 'none'
  const isArena = provider === 'codegravity'
  const isTiered = TIERED_PROVIDERS.includes(provider)
  const isPaid = paidTier[provider] ?? false
  const models = provider === 'working' ? workingModels(modelStatus) : modelsFor(provider, liveModels)
  const workingCount = Math.min(workingModels(modelStatus).length, ARENA_MAX_MODELS)

  useEffect(() => {
    setRevealKey(false)
    void refreshModels(provider, 60_000)
  }, [provider, refreshModels])

  // "Working models" starts with none selected; pick the first one.
  useEffect(() => {
    if (provider === 'working' && !model && models.length > 0) {
      setModel(models[0].id)
      void saveConfig(useSettingsStore.getState().toConfig())
    }
  }, [provider, model, models, setModel])

  async function persist() {
    await saveConfig(useSettingsStore.getState().toConfig())
  }

  function handleTheme(v: Theme) {
    setTheme(v)
    // Leaves the theme of an extension, if one was in use, and saves.
    void useExtensionsStore.getState().applyTheme('', null)
  }

  function handleProvider(p: LLMProvider) {
    setProvider(p)
    persist()
  }

  function handleModel(m: string) {
    setModel(m)
    persist()
  }

  function handleLanguage(l: Language) {
    setLanguage(l)
    persist()
  }

  function handleNicknameBlur() {
    persist()
  }

  function handleApiKeyBlur() {
    persist()
    void refreshModels(provider)
  }

  function handleClearApiKey() {
    clearApiKey(provider)
    persist()
    void refreshModels(provider)
  }

  async function handleSelectModelsFolder() {
    const path = await selectFolder()
    if (!path) return
    setApiKey(path)
    await persist()
    void refreshModels(provider)
  }

  function handlePaidTier(paid: boolean) {
    setPaidTier(provider, paid)
    persist()
    void refreshModels(provider)
  }

  function handleClearAllModelStatus() {
    clearAllModelStatus()
    persist()
  }

  function flashIoStatus(msg: string) {
    setIoStatus(msg)
    setTimeout(() => setIoStatus(null), 2500)
  }

  async function handleExportApiKeys() {
    const payload: ApiKeysExportFile = {
      type: 'codegravity-api-keys',
      version: 1,
      exportedAt: Date.now(),
      apiKeys: useSettingsStore.getState().apiKeys,
      paidTier: useSettingsStore.getState().paidTier
    }
    const result = await exportApiKeys(payload)
    if (!result.success) flashIoStatus(t('settings.exportError'))
    else if (result.path) flashIoStatus(t('settings.exportSuccess'))
  }

  async function handleImportApiKeys() {
    const result = await importApiKeys()
    if (!result.success) { flashIoStatus(t('settings.importError')); return }
    if (!result.data) return // user cancelled the file picker

    const data = result.data as Partial<ApiKeysExportFile>
    if (data.type !== 'codegravity-api-keys' || !data.apiKeys) {
      flashIoStatus(t('settings.importError'))
      return
    }

    const imported = Object.fromEntries(Object.entries(data.apiKeys)
      .filter(([id, key]) => typeof key === 'string' && PROVIDERS.some(p => p.id === id)))
    useSettingsStore.setState(s => ({
      apiKeys: { ...s.apiKeys, ...imported },
      paidTier: { ...s.paidTier, ...(data.paidTier ?? {}) }
    }))
    await persist()
    void refreshModels(provider)
    flashIoStatus(t('settings.importSuccess'))
  }

  /** Wipes the saved config off disk and every in-memory account field, then sends the user back to onboarding. */
  async function handleLogout() {
    setConfirmLogout(false)
    await clearConfig()
    if (useAgentStore.getState().busy) useAgentStore.getState().interrupt()
    useAgentStore.getState().clear()
    useAgentStore.setState({ recordHistory: [] })
    useSettingsStore.getState().logout()
    syncMcp()
    onClose()
  }

  /**
   * Calls every currently visible model with a throwaway one-line prompt asking for a
   * single "." back, purely to see whether the model answers or errors — sequential
   * (not parallel) so a burst of requests doesn't itself trigger rate limiting on
   * providers with tight free-tier quotas. For the "working models" pseudo-provider,
   * each entry is decoded back to its real provider/model/key before calling.
   */
  async function handleTestAllModels() {
    const list = models
    if (list.length === 0) return

    setTesting({ index: 0, total: list.length })
    for (let i = 0; i < list.length; i++) {
      setTesting({ index: i + 1, total: list.length })

      let realProvider = provider
      let realModel = list[i].id
      if (provider === 'working') {
        const decoded = decodeWorkingModel(list[i].id)
        if (!decoded) continue
        realProvider = decoded.provider
        realModel = decoded.model
      }

      markPending(realProvider, realModel, true)
      // One model that never answers shouldn't hold up the rest of the test.
      const requestId = crypto.randomUUID()
      const timer = setTimeout(() => { void window.codegravity.aiAbort(requestId) }, TEST_TIMEOUT_MS)
      const res = await chat({
        requestId,
        provider: realProvider,
        apiKey: apiKeys[realProvider] ?? '',
        model: realModel,
        messages: [{ role: 'user', content: t('settings.testModelPrompt') }]
      })
      clearTimeout(timer)
      markPending(realProvider, realModel, false)
      recordModelResult(realProvider, realModel, res)
      await persist()
    }
    setTesting(null)
  }

  const canTest = models.length > 0 && (provider === 'working' || apiKey.trim().length > 0 || provider === 'ollama')

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-[420px] max-h-[80vh] overflow-y-auto bg-bg-secondary border border-border-color rounded-lg shadow-2xl"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-color">
          <span className="text-sm font-medium text-fg-primary">{t('settings.title')}</span>
          <div className="flex items-center gap-3">
            <button
              onClick={handleExportApiKeys}
              title={t('settings.exportApiKeys')}
              className="text-fg-muted hover:text-fg-primary transition-colors"
            >
              <Download size={14} />
            </button>
            <button
              onClick={handleImportApiKeys}
              title={t('settings.importApiKeys')}
              className="text-fg-muted hover:text-fg-primary transition-colors"
            >
              <Upload size={14} />
            </button>
            <button onClick={onClose} className="text-fg-secondary hover:text-fg-primary transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>

        {ioStatus && (
          <p className="px-4 pt-2 text-[11px] text-fg-muted text-center">{ioStatus}</p>
        )}

        <div className="p-4 space-y-6">
          {/* Theme */}
          <div>
            <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('settings.colorTheme')}</label>
            <div className="flex gap-2">
              <button
                onClick={() => handleTheme('dark')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 rounded border text-xs transition-colors ${
                  theme === 'dark'
                    ? 'border-[#007acc] bg-[#007acc]/10 text-fg-primary'
                    : 'border-border-color text-fg-secondary hover:border-border-hover'
                }`}
              >
                <Moon size={13} /> {t('settings.dark')}
              </button>
              <button
                onClick={() => handleTheme('light')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 rounded border text-xs transition-colors ${
                  theme === 'light'
                    ? 'border-[#007acc] bg-[#007acc]/10 text-fg-primary'
                    : 'border-border-color text-fg-secondary hover:border-border-hover'
                }`}
              >
                <Sun size={13} /> {t('settings.light')}
              </button>
            </div>
          </div>

          {/* Language */}
          <div>
            <DropdownField label={t('settings.language')} options={LANGUAGES} value={language} onChange={handleLanguage} />
            <p className="mt-1.5 text-[11px] text-fg-muted">{t('settings.languageRestartHint')}</p>
          </div>

          {/* Updates */}
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoUpdate}
              onChange={e => { useSettingsStore.setState({ autoUpdate: e.target.checked }); void persist() }}
              className="mt-0.5 accent-[#007acc]"
            />
            <span>
              <span className="block text-xs text-fg-primary">{t('settings.autoUpdate')}</span>
              <span className="block mt-0.5 text-[11px] text-fg-muted">{t('settings.autoUpdateHint')}</span>
            </span>
          </label>

          {/* Agent Nickname */}
          <div>
            <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('settings.agentNickname')}</label>
            <input
              type="text"
              value={nickname}
              onChange={e => setNickname(e.target.value)}
              onBlur={handleNicknameBlur}
              placeholder={t('settings.agentNicknamePlaceholder')}
              className="w-full bg-input-bg border border-border-color rounded px-3 py-2 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue transition-colors"
            />
          </div>

          {/* Agent Provider + Model */}
          <div className="space-y-3">
            <DropdownField
              label={t('settings.agentProvider')}
              options={PROVIDERS.map(p => ({ id: p.id, label: p.id === 'working' ? t('settings.workingModelsLabel') : p.label }))}
              value={provider}
              onChange={handleProvider}
              icon={id => <ProviderIcon provider={id} size={14} />}
              mark={id => id === 'working' || id === 'codegravity' ? workingModels(modelStatus).length > 0 : isProviderConfigured(id, apiKeys)}
            />

            {isTiered && (
              <div>
                <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('settings.apiPlan')}</label>
                <div className="flex gap-2">
                  <button
                    onClick={() => handlePaidTier(false)}
                    className={`flex-1 py-1.5 rounded border text-xs transition-colors ${
                      !isPaid
                        ? 'border-[#007acc] bg-[#007acc]/10 text-fg-primary'
                        : 'border-border-color text-fg-secondary hover:border-border-hover'
                    }`}
                  >
                    {t('settings.planFree')}
                  </button>
                  <button
                    onClick={() => handlePaidTier(true)}
                    className={`flex-1 py-1.5 rounded border text-xs transition-colors ${
                      isPaid
                        ? 'border-[#007acc] bg-[#007acc]/10 text-fg-primary'
                        : 'border-border-color text-fg-secondary hover:border-border-hover'
                    }`}
                  >
                    {t('settings.planPaid')}
                  </button>
                </div>
                <p className="text-[10px] text-fg-muted mt-1">{t('settings.apiPlanHint')}</p>
              </div>
            )}

            {isArena ? (
              <div>
                <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('settings.model')}</label>
                <p className="px-3 py-2 rounded border border-border-color bg-input-bg text-xs text-fg-muted">
                  {t('settings.arenaModelInfo')} <strong className="text-fg-primary">{workingCount}</strong>
                </p>
              </div>
            ) : models.length > 0 ? (
              <DropdownField
                label={t('settings.model')}
                options={models}
                value={model}
                onChange={handleModel}
                icon={id => <ModelStatusDot status={isModelPending(pendingModels, provider, id) ? 'pending' : getDisplayModelStatus(modelStatus, provider, id)} />}
              />
            ) : (
              <div>
                <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-2">{t('settings.model')}</label>
                <p className="px-3 py-2 rounded border border-border-color bg-input-bg text-xs text-fg-muted">
                  {provider === 'working'
                    ? t('settings.noWorkingModelsYet')
                    : isTiered && apiKey ? t('settings.noFreeModels') : t('settings.ollamaFolderHint')}
                </p>
              </div>
            )}

            {listErrors[provider] && (
              <p className="text-[11px] text-error">{renderMessage(t, listErrors[provider]!)}</p>
            )}

            {hasNoCredential ? (
              <p className="text-[11px] text-fg-muted">{isArena ? t('settings.arenaHint') : t('settings.workingModelsHint')}</p>
            ) : (
              <div>
                <label className="block text-xs text-fg-secondary uppercase tracking-wider mb-1.5">
                  {t(currentProvider.apiKeyLabelKey!)}
                </label>
                {isFolderCredential ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={apiKey}
                      placeholder={currentProvider.apiKeyPlaceholder}
                      className="flex-1 bg-input-bg border border-border-color rounded px-3 py-2 text-xs text-fg-primary placeholder:text-fg-muted cursor-default font-mono"
                    />
                    <button
                      onClick={handleSelectModelsFolder}
                      className="px-3 py-2 bg-input-bg border border-border-color rounded text-xs text-fg-primary hover:bg-bg-tertiary hover:border-accent-blue transition-colors whitespace-nowrap"
                    >
                      {t('welcome.browse')}
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <input
                      type={revealKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={e => setApiKey(e.target.value)}
                      onBlur={handleApiKeyBlur}
                      placeholder={currentProvider.apiKeyPlaceholder}
                      className="w-full bg-input-bg border border-border-color rounded pl-3 pr-14 py-2 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue transition-colors font-mono"
                    />
                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                      <button
                        onClick={() => setRevealKey(v => !v)}
                        title={t('settings.showApiKey')}
                        className="text-fg-muted hover:text-fg-primary transition-colors"
                      >
                        {revealKey ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                      <button
                        onClick={handleClearApiKey}
                        title={t('settings.clearApiKey')}
                        className="text-fg-muted hover:text-error transition-colors"
                      >
                        <BrushCleaning size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <SpendingSettings />
          <McpSettings />

          <div className="pt-2 border-t border-border-color space-y-2">
            <div className="flex gap-2">
              <button
                onClick={handleTestAllModels}
                disabled={!canTest || testing !== null}
                className="flex-1 py-1.5 rounded border border-border-color text-xs text-fg-secondary hover:border-accent-blue hover:text-fg-primary transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {testing ? `${t('settings.testingModels')} ${testing.index}/${testing.total}` : t('settings.testAllModels')}
              </button>
              <button
                onClick={handleClearAllModelStatus}
                disabled={testing !== null}
                className="flex-1 py-1.5 rounded border border-border-color text-xs text-fg-secondary hover:border-error hover:text-error transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {t('settings.clearAllModelStatus')}
              </button>
            </div>
            <p className="text-[11px] text-fg-muted text-center">{t('settings.comingSoon')}</p>
          </div>

          <div className="pt-2 border-t border-border-color">
            <button
              onClick={() => setConfirmLogout(true)}
              className="w-full flex items-center justify-center gap-2 py-1.5 rounded border border-border-color text-xs text-fg-secondary hover:border-error hover:text-error transition-colors"
            >
              <LogOut size={13} /> {t('settings.logout')}
            </button>
          </div>
        </div>
      </div>

      {confirmLogout && (
        <Dialog
          title={t('settings.logoutConfirmTitle')}
          message={t('settings.logoutConfirmMessage')}
          onClose={() => setConfirmLogout(false)}
          buttons={[
            { label: t('dialog.cancel'), onClick: () => setConfirmLogout(false) },
            { label: t('settings.logout'), onClick: handleLogout, variant: 'danger' }
          ]}
        />
      )}
    </div>
  )
}
