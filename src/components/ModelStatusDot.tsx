import type { ModelHealth } from '@/stores/settingsStore'

/** Green = last call to this model succeeded, red = it errored, blue (pulsing) = a call is in flight right now, light gray = never tried. */
export default function ModelStatusDot({ status }: { status: ModelHealth | 'pending' | 'unknown' }) {
  const color =
    status === 'pending' ? 'bg-blue-500 animate-pulse' :
    status === 'ok' ? 'bg-green-500' :
    status === 'error' ? 'bg-red-500' : 'bg-fg-muted/30'
  return <span className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${color}`} />
}
