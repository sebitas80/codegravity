import { create } from 'zustand'
import type { LLMProvider } from '@/types'
import { getProvider, defaultModelFor, encodeWorkingModel, PROVIDERS, type ModelOption } from '@/ai/providers'
import { saveConfig } from '@/services/ipc-client'
import { useSettingsStore, type ModelHealth } from './settingsStore'

interface ModelsState {
  /** Current model lists, newest first: from each provider's API when there's a key, else from the public catalog (or the Ollama folder scan). */
  byProvider: Partial<Record<LLMProvider, ModelOption[]>>
  loading: Partial<Record<LLMProvider, boolean>>
  /** Why the last live listing failed ("t:<key>" messages are translated by renderMessage). */
  errors: Partial<Record<LLMProvider, string>>
  /** Fetches the provider's current models; skipped if the list is younger than `maxAgeMs`. */
  refresh: (provider: LLMProvider, maxAgeMs?: number) => Promise<void>
}

function toOptions(ids: string[]): ModelOption[] {
  return ids.map(id => ({ id, label: id }))
}

/** When each list was last fetched, and with which key and plan: changing either makes it stale. */
const fetched: Partial<Record<LLMProvider, { at: number; for: string }>> = {}
/** Bumped per request, so when the key or plan changes mid-request only the newest answer is kept. */
const requestSeq: Partial<Record<LLMProvider, number>> = {}

/** A model the user never picked by hand follows the provider's newest release. */
function followNewest(provider: LLMProvider, models: ModelOption[]) {
  const settings = useSettingsStore.getState()
  if (settings.provider !== provider || !(settings.modelAuto || !settings.model)) return
  // Local models have no releases to follow: only replace one that's missing.
  if (provider === 'ollama' && models.some(m => m.id === settings.model)) return
  const next = defaultModelFor(provider, models)
  if (!next || next === settings.model) return
  settings.setAutoModel(next)
  if (settings.isConfigured) void saveConfig(useSettingsStore.getState().toConfig())
}

export const useModelsStore = create<ModelsState>((set, get) => ({
  byProvider: {},
  loading: {},
  errors: {},

  refresh: async (provider, maxAgeMs = 0) => {
    // The "working models" and "CodeGravity-Code" pseudo-providers have no API of their
    // own to query — their model lists are derived live from modelStatus (see below).
    if (provider === 'working' || provider === 'codegravity') return
    const { apiKeys, paidTier } = useSettingsStore.getState()
    const credential = (apiKeys[provider] ?? '').trim()
    const fetchedFor = `${paidTier[provider] ?? false}:${credential}`
    const last = fetched[provider]
    if (last?.for === fetchedFor && Date.now() - last.at < maxAgeMs) return

    const seq = requestSeq[provider] = (requestSeq[provider] ?? 0) + 1
    if (provider === 'ollama' && !credential) {
      set(s => ({ byProvider: { ...s.byProvider, ollama: undefined }, errors: { ...s.errors, ollama: undefined } }))
      return
    }

    fetched[provider] = { at: Date.now(), for: fetchedFor }
    set(s => ({ loading: { ...s.loading, [provider]: true } }))
    let models: ModelOption[] = []
    let error: string | undefined
    try {
      if (provider === 'ollama') {
        const res = await window.codegravity.aiOllamaLocalModels(credential)
        models = toOptions(res.models)
        if (!res.success) error = res.error ?? ''
      } else {
        const res = await window.codegravity.aiListModels({ provider, apiKey: credential, paidTier: paidTier[provider] ?? false })
        models = res.models
        if (!res.success) error = res.error ?? ''
      }
    } catch (err) {
      error = String(err)
    }

    if (requestSeq[provider] !== seq) return
    // Failed or offline: try again at the next opportunity instead of waiting for it to age.
    if (error !== undefined || models.length === 0) delete fetched[provider]
    set(s => ({
      loading: { ...s.loading, [provider]: false },
      errors: { ...s.errors, [provider]: error },
      // Nothing came back at all (offline, no cached catalog): keep the previous list, or the built-in one.
      byProvider: models.length > 0 || error === undefined && credential ? { ...s.byProvider, [provider]: models } : s.byProvider
    }))
    if (models.length > 0) followNewest(provider, models)
  }
}))

const AUTO_REFRESH_MS = 30 * 60_000

/** Keeps the lists of the selected provider and of every one with a key current while the app is open. Returns a stop function. */
export function startModelAutoRefresh(): () => void {
  function refreshAll() {
    const { provider, apiKeys } = useSettingsStore.getState()
    for (const p of PROVIDERS) {
      if (p.id === provider || apiKeys[p.id]?.trim()) void useModelsStore.getState().refresh(p.id, AUTO_REFRESH_MS)
    }
  }
  refreshAll()
  const timer = setInterval(refreshAll, 5 * 60_000)
  // Timers don't run while the computer sleeps: catch up as soon as the user comes back.
  window.addEventListener('focus', refreshAll)
  return () => { clearInterval(timer); window.removeEventListener('focus', refreshAll) }
}

/**
 * Every model available for the provider: the live list from its API or the
 * public catalog when we have one, otherwise the static fallback. Ollama has no fallback — its models
 * only show once the models folder is configured.
 */
export function modelsFor(
  provider: LLMProvider,
  byProvider: Partial<Record<LLMProvider, ModelOption[]>>
): ModelOption[] {
  return byProvider[provider] ?? getProvider(provider).models
}

/**
 * Live roster for the "working models" pseudo-provider: every provider+model pair
 * currently marked 'ok' in modelStatus, encoded so picking one can be traced back to
 * its real provider/model. Recomputed on every render — modelStatus is small (a few
 * dozen entries at most), so there's no need to cache this.
 */
export function workingModels(modelStatus: Partial<Record<LLMProvider, Record<string, ModelHealth>>>): ModelOption[] {
  const out: ModelOption[] = []
  const { byProvider } = useModelsStore.getState()
  for (const p of PROVIDERS) {
    if (p.id === 'working' || p.id === 'codegravity') continue
    const entries = modelStatus[p.id]
    if (!entries) continue
    for (const [modelId, status] of Object.entries(entries)) {
      if (status !== 'ok') continue
      const knownLabel = modelsFor(p.id, byProvider).find(m => m.id === modelId)?.label
      out.push({ id: encodeWorkingModel(p.id, modelId), label: `${p.label}: ${knownLabel ?? modelId}` })
    }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label))
}
