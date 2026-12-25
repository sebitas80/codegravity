import { Search, Package } from 'lucide-react'
import { useT } from '@/i18n/useT'

export default function ExtensionsPanel() {
  const t = useT()
  return (
    <div className="flex flex-col h-full">
      <div className="px-2 py-2 border-b border-border-color shrink-0">
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            placeholder={t('extensions.placeholder')}
            className="w-full bg-input-bg border border-border-color rounded pl-7 pr-3 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent-blue outline-none"
            readOnly
          />
        </div>
      </div>
      <div className="flex-1 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <Package size={32} strokeWidth={1} className="text-border-color" />
        <p className="text-xs text-fg-muted">{t('extensions.empty')}</p>
      </div>
    </div>
  )
}
