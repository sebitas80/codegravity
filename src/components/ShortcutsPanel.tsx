import { shownKeys } from '@/lib/system'
import { X } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { shortcuts } from '@/i18n/shortcuts'

export default function ShortcutsPanel({ onClose }: { onClose: () => void }) {
  const language = useSettingsStore(s => s.language)
  const doc = shortcuts[language] ?? shortcuts.en

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-[640px] max-w-[90vw] max-h-[85vh] flex flex-col bg-bg-secondary border border-border-color rounded-lg shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-border-color shrink-0">
          <span className="text-sm font-medium text-fg-primary">{doc.title}</span>
          <button onClick={onClose} className="text-fg-secondary hover:text-fg-primary transition-colors">
            <X size={16} />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-6">
          {doc.sections.map((s, i) => (
            <div key={i}>
              <h3 className="text-sm font-semibold text-fg-primary mb-2">{s.heading}</h3>
              <div className="space-y-1.5">
                {s.items.map((item, j) => (
                  <div key={j} className="flex items-start justify-between gap-4 text-xs">
                    <span className="text-fg-secondary leading-relaxed">{item.description}</span>
                    <span className="shrink-0 font-mono text-[10px] text-fg-primary bg-input-bg border border-border-color rounded px-1.5 py-0.5 whitespace-nowrap">
                      {shownKeys(item.keys)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
