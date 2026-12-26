import { create } from 'zustand'
import type { AgentAsk, AppConfig, LLMProvider, McpServerConfig, Spending, Theme, Language } from '@/types'
import { defaultModelFor, decodeWorkingModel } from '@/ai/providers'
import { detectSystemLanguage } from '@/i18n/detectLanguage'
import { useModelsStore } from './modelsStore'

export type ModelHealth = 'ok' | 'error'

/** Looking is free; changing files or running commands is the user's call until they say otherwise. */
const DEFAULT_ASK: AgentAsk = { read: false, write: true, run: true, mcp: true }

interface SettingsState {
  username: string
  /** How the user wants the AI agent to address them in chat (distinct from `username`). */
  nickname: string
  workspacePath: string
  provider: LLMProvider
  model: string
  /** True while the model was never picked by hand: it then follows the provider's newest release (see modelsStore.refresh). */
  modelAuto: boolean
  /** One entry per provider; switching providers never carries a key across. */
  apiKeys: Partial<Record<LLMProvider, string>>
  /** Per-provider "I have a paid plan" toggle for providers whose free/paid model split we filter. */
  paidTier: Partial<Record<LLMProvider, boolean>>
  /** Outcome of the last real call to each provider+model. Absent = never tried. */
  modelStatus: Partial<Record<LLMProvider, Record<string, ModelHealth>>>
  theme: Theme
  /** "extension id|file" of the colour theme in use; empty for the app's own. */
  extensionTheme: string
  iconTheme: string
  disabledExtensions: string[]
  language: Language
  /** Look for new versions of the app in the background. */
  autoUpdate: boolean
  agentAsk: AgentAsk
  mcpServers: Record<string, McpServerConfig>
  spending: Record<string, Spending>
  spendingLimit: number
  textOnlyModels: string[]
  isConfigured: boolean

  setUsername: (v: string) => void
  setNickname: (v: string) => void
  setWorkspacePath: (v: string) => void
  setProvider: (v: LLMProvider) => void
  setModel: (v: string) => void
  /** Moves a never-hand-picked model to the current default. */
  setAutoModel: (v: string) => void
  /** Sets the key for the currently selected provider. */
  setApiKey: (v: string) => void
  clearApiKey: (provider: LLMProvider) => void
  setPaidTier: (provider: LLMProvider, paid: boolean) => void
  setModelStatus: (provider: LLMProvider, model: string, status: ModelHealth) => void
  /** Wipes health dots for every provider/model, not just the active one. */
  clearAllModelStatus: () => void
  setTheme: (v: Theme) => void
  setExtensionTheme: (v: string) => void
  setLanguage: (v: Language) => void
  loadFromConfig: (config: AppConfig) => void
  toConfig: () => AppConfig
  /** Wipes every account/session field (workspace, provider, API keys, model health) back to first-run defaults. Deliberately keeps `theme`/`language` — those are device UI prefs, not account data. Does NOT touch disk; caller is responsible for also clearing the saved config file. */
  logout: () => void
}

/** Older configs stored a single `apiKey`; attach it to the provider it was saved with. */
function migrateApiKeys(config: AppConfig): Partial<Record<LLMProvider, string>> {
  if (config.apiKeys) return config.apiKeys
  return config.apiKey ? { [config.provider]: config.apiKey } : {}
}

export function currentApiKey(s: Pick<SettingsState, 'provider' | 'apiKeys'>): string {
  return s.apiKeys[s.provider] ?? ''
}

/** Undefined (never called) reads as "unknown", distinct from 'ok'/'error'. */
export function getModelStatus(
  modelStatus: SettingsState['modelStatus'],
  provider: LLMProvider,
  model: string
): ModelHealth | 'unknown' {
  return modelStatus[provider]?.[model] ?? 'unknown'
}

/**
 * Same as `getModelStatus`, but also understands the "working models" pseudo-provider:
 * its entries are composite ids pointing at a real provider+model, so the dot shown
 * next to them reflects that real pair's status (always 'ok' by construction, but this
 * keeps a single source of truth instead of assuming so).
 */
export function getDisplayModelStatus(
  modelStatus: SettingsState['modelStatus'],
  provider: LLMProvider,
  model: string
): ModelHealth | 'unknown' {
  if (provider === 'working') {
    const decoded = decodeWorkingModel(model)
    return decoded ? getModelStatus(modelStatus, decoded.provider, decoded.model) : 'unknown'
  }
  return getModelStatus(modelStatus, provider, model)
}

const FORMER_DEFAULTS = new Set([
  'claude-opus-5-5', 'gpt-6.1-sol', 'gemini-3.8-flash', 'qwen3.8-max', 'kimi-k3', 'moonshotai/kimi-k3', 'anthropic/claude-opus-5.5'
])

export const useSettingsStore = create<SettingsState>((set, get) => ({
  username: '',
  nickname: '',
  workspacePath: '',
  provider: 'claude',
  model: defaultModelFor('claude'),
  modelAuto: true,
  apiKeys: {},
  paidTier: {},
  modelStatus: {},
  theme: 'dark',
  extensionTheme: '',
  iconTheme: '',
  disabledExtensions: [],
  // First run: follow the OS language when we have a translation for it.
  language: detectSystemLanguage(),
  autoUpdate: true,
  agentAsk: DEFAULT_ASK,
  mcpServers: {},
  spending: {},
  spendingLimit: 0,
  textOnlyModels: [],
  isConfigured: false,

  setUsername: (v) => set({ username: v }),
  setNickname: (v) => set({ nickname: v }),
  setWorkspacePath: (v) => set({ workspacePath: v }),
  setProvider: (v) => set({
    provider: v,
    model: defaultModelFor(v, useModelsStore.getState().byProvider[v]),
    modelAuto: true
  }),
  setModel: (v) => set({ model: v, modelAuto: false }),
  setAutoModel: (v) => set({ model: v }),
  setApiKey: (v) => set(s => ({ apiKeys: { ...s.apiKeys, [s.provider]: v } })),
  clearApiKey: (provider) => set(s => {
    const next = { ...s.apiKeys }
    delete next[provider]
    return { apiKeys: next }
  }),
  setPaidTier: (provider, paid) => set(s => ({ paidTier: { ...s.paidTier, [provider]: paid } })),
  setModelStatus: (provider, model, status) => set(s => ({
    modelStatus: {
      ...s.modelStatus,
      [provider]: { ...s.modelStatus[provider], [model]: status }
    }
  })),
  clearAllModelStatus: () => set({ modelStatus: {} }),
  setTheme: (v) => set({ theme: v }),
  setExtensionTheme: (v) => set({ extensionTheme: v }),
  setLanguage: (v) => set({ language: v }),

  loadFromConfig: (config) => set({
    username: config.username,
    nickname: config.nickname ?? '',
    workspacePath: config.workspacePath,
    provider: config.provider,
    model: config.model ?? defaultModelFor(config.provider),
    // Settings saved by older versions don't say whether the model was picked by hand: if it's the
    // one that version preselected, assume it wasn't.
    modelAuto: config.modelAuto ?? (!config.model || FORMER_DEFAULTS.has(config.model)),
    apiKeys: migrateApiKeys(config),
    paidTier: config.paidTier ?? {},
    modelStatus: config.modelStatus ?? {},
    theme: config.theme ?? 'dark',
    extensionTheme: config.extensionTheme ?? '',
    iconTheme: config.iconTheme ?? '',
    disabledExtensions: config.disabledExtensions ?? [],
    language: config.language ?? detectSystemLanguage(),
    autoUpdate: config.autoUpdate ?? true,
    agentAsk: { ...DEFAULT_ASK, ...config.agentAsk },
    mcpServers: config.mcpServers ?? {},
    spending: config.spending ?? {},
    spendingLimit: config.spendingLimit ?? 0,
    textOnlyModels: config.textOnlyModels ?? [],
    isConfigured: true
  }),

  logout: () => set({
    username: '',
    nickname: '',
    workspacePath: '',
    provider: 'claude',
    model: defaultModelFor('claude'),
    modelAuto: true,
    apiKeys: {},
    paidTier: {},
    modelStatus: {},
    mcpServers: {},
    spending: {},
    spendingLimit: 0,
    textOnlyModels: [],
    isConfigured: false
  }),

  toConfig: (): AppConfig => ({
    username: get().username,
    nickname: get().nickname,
    workspacePath: get().workspacePath,
    provider: get().provider,
    model: get().model,
    modelAuto: get().modelAuto,
    apiKeys: get().apiKeys,
    paidTier: get().paidTier,
    modelStatus: get().modelStatus,
    theme: get().theme,
    extensionTheme: get().extensionTheme,
    iconTheme: get().iconTheme,
    disabledExtensions: get().disabledExtensions,
    language: get().language,
    autoUpdate: get().autoUpdate,
    agentAsk: get().agentAsk,
    mcpServers: get().mcpServers,
    spending: get().spending,
    spendingLimit: get().spendingLimit,
    textOnlyModels: get().textOnlyModels,
    createdAt: Date.now()
  })
}))
