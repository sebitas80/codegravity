import { useSettingsStore } from '@/stores/settingsStore'
import { TIERED_PROVIDERS } from './providers'
import type { AiChatRequest, AiChatResult, ChatEvent, LLMProvider, ModelInfo, Spending, TokenUsage } from '@/types'

/** Every call to a model goes through here, so what is spent is counted and the limit is respected. */

const NO_INFO: ModelInfo = { input: null, output: null, cacheRead: null, cacheWrite: null, tools: null, images: null }
const INFO_WAIT_MS = 4000

export const modelKey = (provider: LLMProvider, model: string) => `${provider}::${model}`

/** Models that turned out not to see images, whatever the catalog says. */
const blind = new Set<string>()
export const markBlind = (provider: LLMProvider, model: string) => { blind.add(modelKey(provider, model)) }

/** What the public catalog knows of a model. Offline it doesn't hold anything up. */
export async function modelInfo(provider: LLMProvider, model: string): Promise<ModelInfo> {
  const found = await Promise.race([
    window.codegravity.aiModelInfo(provider, model).catch(() => null),
    new Promise<null>(done => setTimeout(done, INFO_WAIT_MS, null))
  ])
  const info = found ?? NO_INFO
  return blind.has(modelKey(provider, model)) ? { ...info, images: false } : info
}

/** In dollars; null when nobody knows the price. */
export function costOf(usage: TokenUsage, info: ModelInfo, free: boolean): number | null {
  if (usage.cost !== undefined) return usage.cost
  if (free) return 0
  if (info.input === null || info.output === null) return null
  const cacheRead = info.cacheRead ?? info.input
  const cacheWrite = info.cacheWrite ?? info.input
  return (usage.input * info.input + usage.output * info.output + usage.cacheRead * cacheRead + usage.cacheWrite * cacheWrite) / 1e6
}

export const thisMonth = () => new Date().toLocaleDateString('sv').slice(0, 7)

export const NOTHING: Spending = { tokens: 0, cost: 0 }
export const plus = (a: Spending | undefined, b: Spending): Spending => ({ tokens: (a?.tokens ?? 0) + b.tokens, cost: (a?.cost ?? 0) + b.cost })

export function limitReached(): boolean {
  const { spending, spendingLimit } = useSettingsStore.getState()
  return spendingLimit > 0 && (spending[thisMonth()]?.cost ?? 0) >= spendingLimit
}

export type Counted = AiChatResult & {
  /** What this call used. `cost` is null when the price isn't known. */
  spent?: { tokens: number; cost: number | null }
}

export async function chat(req: AiChatRequest, onEvent?: (event: ChatEvent) => void): Promise<Counted> {
  if (req.provider !== 'ollama' && limitReached()) return { success: false, content: '', error: 't:agent.limitReached' }
  const res: AiChatResult = await window.codegravity.aiChat(req, onEvent).catch(err => ({ success: false, content: '', error: String(err) }))
  if (res.error === 't:agent.noImages') markBlind(req.provider, req.model)
  if (!res.usage) return res

  const { usage } = res
  const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  const free = req.provider === 'ollama' || (TIERED_PROVIDERS.includes(req.provider) && !useSettingsStore.getState().paidTier[req.provider])
  const cost = costOf(usage, free ? NO_INFO : await modelInfo(req.provider, req.model), free)
  const month = thisMonth()
  useSettingsStore.setState(s => ({ spending: { ...s.spending, [month]: plus(s.spending[month], { tokens, cost: cost ?? 0 }) } }))
  return { ...res, spent: { tokens, cost } }
}

export function formatMoney(dollars: number): string {
  return `$${dollars > 0 && dollars < 0.01 ? dollars.toFixed(4) : dollars.toFixed(2)}`
}

export function formatTokens(tokens: number, language: string): string {
  return new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)
}
