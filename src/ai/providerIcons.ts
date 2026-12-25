import { siGooglegemini, siDeepseek, siQwen, siNvidia, siOllama, siOpenrouter, siHuggingface, siPerplexity } from 'simple-icons'
// simple-icons dropped OpenAI (trademark takedown) and never carried Claude/Kimi/Groq's own
// marks (only Anthropic's/Moonshot's parent-company logos) — these four come from lobehub's
// static SVG set instead, which has the actual per-product logos.
import claudeSvg from '@lobehub/icons-static-svg/icons/claude.svg?raw'
import openaiSvg from '@lobehub/icons-static-svg/icons/openai.svg?raw'
import kimiSvg from '@lobehub/icons-static-svg/icons/kimi.svg?raw'
import groqSvg from '@lobehub/icons-static-svg/icons/groq.svg?raw'
// Mistral/Cohere's colored marks use several fills of their own (no single brand hex), and
// simple-icons has neither Cohere nor xAI/Grok at all — all three come from lobehub too.
import mistralSvg from '@lobehub/icons-static-svg/icons/mistral-color.svg?raw'
import cohereSvg from '@lobehub/icons-static-svg/icons/cohere-color.svg?raw'
import xaiSvg from '@lobehub/icons-static-svg/icons/xai.svg?raw'
import type { LLMProvider } from '@/types'

/** Wraps a simple-icons path in a standalone `<svg>` filled with its real brand color. */
function coloredSvg(path: string, hex: string): string {
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path fill="#${hex}" d="${path}"/></svg>`
}

/** Same, but forced to `currentColor` — for logos whose real brand color is near-black and would vanish on a dark background. */
function monochromeSvg(path: string): string {
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="${path}"/></svg>`
}

/**
 * Real brand logos as inline SVG markup, ready for `dangerouslySetInnerHTML` (ProviderIcon).
 * claude/openai/kimi/groq are already monochrome `currentColor` SVGs straight from the source
 * package. Only the "working models" pseudo-provider has no entry — it's not a real brand.
 */
export const PROVIDER_ICONS: Partial<Record<LLMProvider, string>> = {
  claude: claudeSvg,
  openai: openaiSvg,
  kimi: kimiSvg,
  groq: groqSvg,
  gemini: coloredSvg(siGooglegemini.path, siGooglegemini.hex),
  deepseek: coloredSvg(siDeepseek.path, siDeepseek.hex),
  qwen: coloredSvg(siQwen.path, siQwen.hex),
  nvidia: coloredSvg(siNvidia.path, siNvidia.hex),
  ollama: monochromeSvg(siOllama.path),
  openrouter: coloredSvg(siOpenrouter.path, siOpenrouter.hex),
  mistral: mistralSvg,
  cohere: cohereSvg,
  xai: xaiSvg,
  huggingface: coloredSvg(siHuggingface.path, siHuggingface.hex),
  perplexity: coloredSvg(siPerplexity.path, siPerplexity.hex)
}
