import type { LLMProvider } from '@/types'

export interface ModelOption { id: string; label: string }

export interface ProviderDef {
  id: LLMProvider
  label: string
  /** 'anthropic' uses the native Messages API; 'meta' (the "working models" pseudo-provider) never calls an API of its own. */
  kind: 'anthropic' | 'openai-compatible' | 'meta'
  defaultBaseUrl: string
  /** 'secret' is an API key; 'folder' is a local path (Ollama); 'none' means no credential field at all. */
  credential: 'secret' | 'folder' | 'none'
  apiKeyLabelKey?: 'settings.apiKey' | 'settings.modelsFolder'
  apiKeyPlaceholder?: string
  /**
   * Offline fallback: the real list comes from the provider's API or the public catalog and is
   * refreshed on its own (see modelsStore). The first entry sets the family preselected by default
   * (see defaultModelFor). Empty for Ollama: its models
   * come from scanning the local models folder and vary per user. Also empty for
   * the "working models" pseudo-provider: its list is built live from modelStatus.
   */
  models: ModelOption[]
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'claude', label: 'Claude (Anthropic)', kind: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-ant-...',
    models: [
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
      { id: 'claude-opus-5', label: 'Claude Opus 5' },
      { id: 'claude-sonnet-5', label: 'Claude Sonnet 5' },
      { id: 'claude-fable-5', label: 'Claude Fable 5' },
      { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
      { id: 'claude-opus-4-7', label: 'Claude Opus 4.7' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' }
    ]
  },
  {
    id: 'openai', label: 'OpenAI', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.openai.com/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-...',
    models: [
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
      { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
      { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
      { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
      { id: 'gpt-5.6', label: 'GPT-5.6' },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
      { id: 'gpt-5.5', label: 'GPT-5.5' },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' }
    ]
  },
  {
    id: 'gemini', label: 'Google Gemini', kind: 'openai-compatible',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'AIza...',
    models: [
      { id: 'gemini-helium', label: 'Gemini Helium' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
      { id: 'gemini-flash-latest', label: 'Gemini Flash Latest' },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
      { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Latest' },
      { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
      { id: 'gemma-4-31b-it', label: 'Gemma 4 31B IT' },
      { id: 'gemma-4-26b-a4b-it', label: 'Gemma 4 26B A4B IT' },
      { id: 'gemini-pro-latest', label: 'Gemini Pro Latest' },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' }
    ]
  },
  {
    id: 'deepseek', label: 'DeepSeek', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.deepseek.com', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-...',
    models: [
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
      { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash 1214' }
    ]
  },
  {
    id: 'qwen', label: 'Qwen (Alibaba)', kind: 'openai-compatible',
    defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-...',
    models: [
      { id: 'qwen4-max', label: 'Qwen4 Max' },
      { id: 'deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash 1214' },
      { id: 'qwen4-35b-a3b', label: 'Qwen4 35B-A3B' },
      { id: 'glm-5.4', label: 'GLM-5.4' },
      { id: 'kimi-k3.1-pro-prime', label: 'Kimi K3.1 Pro Prime' },
      { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
      { id: 'mindlab/macaron-v1.1-venti-pro', label: 'Macaron V1.1 Venti Pro' },
      { id: 'mindlab/macaron-v1.1-venti', label: 'Macaron V1.1 Venti' },
      { id: 'mindlab/macaron-v1.1-coding-venti', label: 'Macaron V1.1 Coding Venti' },
      { id: 'qwen3.8-flash', label: 'Qwen3.8 Flash' },
      { id: 'glm-5.3-prime', label: 'GLM-5.3 Prime' },
      { id: 'ZHIPU/GLM-5.3', label: 'GLM-5.3' },
      { id: 'qwen3.8-max', label: 'Qwen3.8 Max' },
      { id: 'deepseek-v4-flash-0731', label: 'DeepSeek V4 Flash 0731' }
    ]
  },
  {
    id: 'kimi', label: 'Kimi (Moonshot AI)', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.moonshot.ai/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-...',
    models: [
      { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
      { id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro Highspeed' },
      { id: 'kimi-k3', label: 'Kimi K3' }
    ]
  },
  {
    id: 'nvidia', label: 'NVIDIA NIM', kind: 'openai-compatible',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'nvapi-...',
    models: [
      { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro' },
      { id: 'qwen/qwen4-35b-a3b', label: 'Qwen4 35B-A3B' },
      { id: 'thinkingmachines/inkling-2-mini', label: 'Inkling 2 Mini' },
      { id: 'thinkingmachines/inkling-2-small', label: 'Inkling 2 Small' },
      { id: 'nvidia/nemotron-3.5-bolt-e4b', label: 'Nemotron 3.5 Bolt E4B' },
      { id: 'minimaxai/minimax-m3.1-flash', label: 'MiniMax-M3.1-Flash' },
      { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super VL 120B A12B' },
      { id: 'stepfun-ai/step-5-preview', label: 'Step 5 Preview' },
      { id: 'z-ai/glm-5.3-flash', label: 'GLM-5.3-Flash' },
      { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B A3B' },
      { id: 'nvidia/riva-translate-4b-instruct-v2', label: 'Riva Translate 4B Instruct v2' },
      { id: 'nvidia/ising-calibration-1.5-31b', label: 'Ising Calibration 1.5 31B' },
      { id: 'poolside/laguna-xs-2.1', label: 'Laguna XS 2.1' },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'Nemotron 3 Ultra 550B A55B' }
    ]
  },
  {
    id: 'groq', label: 'Groq', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.groq.com/openai/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'gsk_...',
    models: [
      { id: 'openai/gpt-oss-120b', label: 'GPT OSS 120B' },
      { id: 'qwen/qwen3.8-27b', label: 'Qwen3.8 27B' },
      { id: 'openai/gpt-oss-20b', label: 'GPT OSS 20B' },
      { id: 'allam-2-7b', label: 'ALLaM-2-7b' }
    ]
  },
  {
    id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible',
    defaultBaseUrl: 'https://openrouter.ai/api/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'sk-or-...',
    models: [
      { id: 'anthropic/claude-opus-5.6', label: 'Claude Opus 5.6' },
      { id: 'tencent/hy4.1-flash', label: 'Hy4.1 flash' },
      { id: 'anthropic/claude-sonnet-5.6', label: 'Claude Sonnet 5.6' },
      { id: 'subquadratic/subq-savant-1.5', label: 'SubQ Savant 1.5' },
      { id: 'prime-intellect/intellect-4', label: 'INTELLECT-4' },
      { id: 'google/gemini-helium', label: 'Gemini Helium' },
      { id: '~google/gemini-helium-latest', label: 'Gemini Helium Latest' },
      { id: 'meta/muse-glimmer-1.5', label: 'Muse Glimmer 1.5' },
      { id: 'nex-agi/nex-ic', label: 'Nex-IC' },
      { id: 'mistralai/mistral-5-flash', label: 'Mistral 5 Flash' },
      { id: 'mistralai/mistral-5-nano', label: 'Mistral 5 Nano' },
      { id: 'google/lyria-4', label: 'Lyria 4' },
      { id: 'scaledown/toolcall-fast', label: 'Toolcall Fast' },
      { id: 'deepseek/deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash 1214' }
    ]
  },
  {
    id: 'mistral', label: 'Mistral AI', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.mistral.ai/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    models: [
      { id: 'mistral-large-latest', label: 'Mistral Large (latest)' },
      { id: 'mistral-5-flash', label: 'Mistral 5 Flash' },
      { id: 'mistral-5-nano', label: 'Mistral 5 Nano' },
      { id: 'zai-glm-5-4', label: 'GLM-5.4' },
      { id: 'deepseek-v4-1-flash-1017', label: 'DeepSeek V4.1 Flash 1017' },
      { id: 'mistral-large-4', label: 'Mistral Large 4' },
      { id: 'zai-glm-5-3-flash', label: 'GLM-5.3-Flash' },
      { id: 'zai-glm-5-3', label: 'GLM-5.3' },
      { id: 'mistral-small-2603', label: 'Mistral Small 4' },
      { id: 'mistral-small-latest', label: 'Mistral Small (latest)' },
      { id: 'ministral-14b-2512', label: 'Ministral 3 14B' },
      { id: 'ministral-14b-latest', label: 'Ministral 3 14B (latest)' },
      { id: 'ministral-8b-2512', label: 'Ministral 3 8B' },
      { id: 'ministral-8b-latest', label: 'Ministral 3 8B (latest)' }
    ]
  },
  {
    id: 'cohere', label: 'Cohere', kind: 'openai-compatible',
    // Cohere's OpenAI-compatibility endpoint — the native API isn't chat-completions-shaped.
    defaultBaseUrl: 'https://api.cohere.ai/compatibility/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    models: [
      { id: 'command-a-plus-05-2026', label: 'Command A Plus' },
      { id: 'north-small-translate-1.0', label: 'North Small Translate (north-small-translate-1.0)' },
      { id: 'north-small-translate-09-2026', label: 'North Small Translate (north-small-translate-09-2026)' },
      { id: 'north-mini-code-1-0', label: 'North Mini Code (north-mini-code-1-0)' },
      { id: 'north-mini-code-1.0', label: 'North Mini Code (north-mini-code-1.0)' },
      { id: 'tiny-aya-fire', label: 'Tiny Aya Fire' },
      { id: 'tiny-aya-earth', label: 'Tiny Aya Earth' },
      { id: 'tiny-aya-water', label: 'Tiny Aya Water' },
      { id: 'tiny-aya-global', label: 'Tiny Aya Global' },
      { id: 'command-a-translate-08-2025', label: 'Command A Translate' },
      { id: 'command-a-reasoning-08-2025', label: 'Command A Reasoning' },
      { id: 'command-a-vision-07-2025', label: 'Command A Vision' },
      { id: 'command-a-03-2025', label: 'Command A' },
      { id: 'c4ai-aya-vision-32b', label: 'Aya Vision 32B' }
    ]
  },
  {
    id: 'xai', label: 'xAI (Grok)', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.x.ai/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'xai-...',
    models: [
      { id: 'grok-4.7', label: 'Grok 4.7' },
      { id: 'grok-4.6', label: 'Grok 4.6' },
      { id: 'grok-4.5', label: 'Grok 4.5' },
      { id: 'grok-4.3', label: 'Grok 4.3' },
      { id: 'grok-4.20-0309-reasoning', label: 'Grok 4.20 (Reasoning)' },
      { id: 'grok-4.20-multi-agent-0309', label: 'Grok 4.20 Multi-Agent' },
      { id: 'grok-4.20-0309-non-reasoning', label: 'Grok 4.20 (Non-Reasoning)' }
    ]
  },
  {
    id: 'huggingface', label: 'Hugging Face', kind: 'openai-compatible',
    // HF's router aggregates many inference providers behind one OpenAI-compatible endpoint;
    // its /v1/models list is already pre-filtered to text-output-capable chat models.
    defaultBaseUrl: 'https://router.huggingface.co/v1', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'hf_...',
    models: [
      { id: 'moonshotai/Kimi-K3', label: 'Kimi K3' },
      { id: 'zai-org/GLM-5.3', label: 'GLM 5.3' },
      { id: 'zai-org/GLM-5.3-Flash', label: 'GLM 5.3 Flash' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', label: 'DeepSeek V4 Pro' },
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', label: 'DeepSeek V4.1 Flash' },
      { id: 'Qwen/Qwen3.8-27B', label: 'Qwen3.8 27B' },
      { id: 'MiniMaxAI/MiniMax-M3', label: 'MiniMax M3' },
      { id: 'moonshotai/Kimi-K2.7-Code', label: 'Kimi K2.7 Code' },
      { id: 'moonshotai/Kimi-K2.6', label: 'Kimi K2.6' },
      { id: 'XiaomiMiMo/MiMo-V2.6-Pro-RL', label: 'MiMo V2.6 Pro' },
      { id: 'Qwen/Qwen3.6-35B-A3B', label: 'Qwen3.6 35B' },
      { id: 'google/gemma-4-31B-it', label: 'Gemma 4 31B' },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B' },
      { id: 'meta-llama/Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B' },
      { id: 'meta-llama/Llama-3.1-8B-Instruct', label: 'Llama 3.1 8B' }
    ]
  },
  {
    id: 'perplexity', label: 'Perplexity', kind: 'openai-compatible',
    defaultBaseUrl: 'https://api.perplexity.ai', credential: 'secret',
    apiKeyLabelKey: 'settings.apiKey', apiKeyPlaceholder: 'pplx-...',
    models: [
      { id: 'sonar-pro', label: 'Sonar Pro' },
      { id: 'sonar', label: 'Sonar' },
      { id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro' },
      { id: 'sonar-deep-research', label: 'Sonar Deep Research' }
    ]
  },
  {
    id: 'ollama', label: 'Ollama (local)', kind: 'openai-compatible',
    defaultBaseUrl: 'http://localhost:11434/v1', credential: 'folder',
    apiKeyLabelKey: 'settings.modelsFolder', apiKeyPlaceholder: 'C:\\Users\\you\\.ollama\\models',
    models: []
  },
  {
    // Not a real API: a live roster of every provider+model pair that last answered
    // successfully (see modelStatus). No credential of its own — picking an entry here
    // delegates the actual call to whichever real provider/key it came from.
    id: 'working', label: 'Working Models', kind: 'meta',
    defaultBaseUrl: '', credential: 'none',
    models: []
  },
  {
    // Also not a real API: fires the same request at every currently-working model in
    // parallel, then has one of them judge the field and picks the best answer. No model
    // list of its own — see callCodeGravityArena in agentStore.ts.
    id: 'codegravity', label: 'CodeGravity-Code', kind: 'meta',
    defaultBaseUrl: '', credential: 'none',
    models: []
  }
]

export function getProvider(id: LLMProvider): ProviderDef {
  return PROVIDERS.find(p => p.id === id) ?? PROVIDERS[0]
}

/** A model id without its version numbers: "claude-opus-5-6" and "claude-opus-5-5" are the same family. */
function modelFamily(id: string): string {
  return id.toLowerCase().replace(/\d+/g, '').replace(/[^a-z/]+/g, '-').replace(/-+$/, '')
}

/**
 * The model to preselect. `available` is the provider's current list, newest first: the default is
 * the newest release of the same family as the built-in one, so it moves on by itself when, say,
 * a new Opus comes out.
 */
export function defaultModelFor(id: LLMProvider, available: ModelOption[] = []): string {
  const builtIn = getProvider(id).models[0]?.id
  if (!builtIn) return available[0]?.id ?? ''
  if (available.length === 0) return builtIn
  const family = modelFamily(builtIn)
  return (available.find(m => modelFamily(m.id) === family) ?? available.find(m => m.id === builtIn) ?? available[0]).id
}

/** A provider counts as configured once its API key (or, for Ollama, its models folder) is saved. */
export function isProviderConfigured(id: LLMProvider, apiKeys: Partial<Record<LLMProvider, string>>): boolean {
  return (apiKeys[id] ?? '').trim().length > 0
}

/**
 * Providers where the model list is filtered by a free/paid toggle (see `ai:listModels`
 * in the main process for the actual free-vs-paid classification per provider).
 */
export const TIERED_PROVIDERS: LLMProvider[] = ['gemini', 'groq', 'nvidia', 'openrouter']

/** Brand accent color per provider — used for the status bar dot and as the fallback monogram color (ProviderIcon) for providers with no logo available. */
export const PROVIDER_ACCENT_COLORS: Partial<Record<LLMProvider, string>> = {
  claude: '#a259ff',
  openai: '#00a67e',
  gemini: '#4285f4',
  deepseek: '#4d6bfe',
  qwen: '#615ced',
  kimi: '#1783ff',
  nvidia: '#76b900',
  groq: '#f55036',
  openrouter: '#8b5cf6',
  mistral: '#fa500f',
  cohere: '#ff7759',
  xai: '#9ca3af',
  huggingface: '#ffd21e',
  perplexity: '#1fb8cd',
  ollama: '#f97316',
  working: '#22c55e',
  codegravity: '#f59e0b'
}

const WORKING_MODEL_SEP = '::'

/** Encodes a real provider+model pair as a single id for the "Working Models" pseudo-provider's list. */
export function encodeWorkingModel(provider: LLMProvider, model: string): string {
  return `${provider}${WORKING_MODEL_SEP}${model}`
}

/** Reverses `encodeWorkingModel`; returns null for anything that isn't a valid encoded pair. */
export function decodeWorkingModel(compositeId: string): { provider: LLMProvider; model: string } | null {
  const idx = compositeId.indexOf(WORKING_MODEL_SEP)
  if (idx === -1) return null
  const provider = compositeId.slice(0, idx) as LLMProvider
  const model = compositeId.slice(idx + WORKING_MODEL_SEP.length)
  if (!model || !PROVIDERS.some(p => p.id === provider)) return null
  return { provider, model }
}
