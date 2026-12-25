import { Sparkles, Trophy } from 'lucide-react'
import { getProvider, PROVIDER_ACCENT_COLORS } from '@/ai/providers'
import { PROVIDER_ICONS } from '@/ai/providerIcons'
import type { LLMProvider } from '@/types'

/** Real logo when we have one (see providerIcons.ts); otherwise a colored initial-letter monogram. */
export default function ProviderIcon({ provider, size = 14 }: { provider: LLMProvider; size?: number }) {
  if (provider === 'working') {
    return <Sparkles size={size} className="text-green-500 shrink-0" />
  }
  if (provider === 'codegravity') {
    return <Trophy size={size} className="text-amber-500 shrink-0" />
  }

  const svg = PROVIDER_ICONS[provider]
  if (svg) {
    return (
      <span
        style={{ width: size, height: size }}
        className="inline-flex shrink-0 [&>svg]:w-full [&>svg]:h-full"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    )
  }

  const initial = getProvider(provider).label.charAt(0).toUpperCase()
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.62, backgroundColor: PROVIDER_ACCENT_COLORS[provider] ?? '#6b7280' }}
      className="shrink-0 rounded-full flex items-center justify-center text-white font-bold leading-none"
    >
      {initial}
    </span>
  )
}
