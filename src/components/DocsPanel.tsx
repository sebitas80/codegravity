import { X } from 'lucide-react'
import { useSettingsStore } from '@/stores/settingsStore'
import { docs } from '@/i18n/docs'

export default function DocsPanel({ onClose }: { onClose: () => void }) {
  const language = useSettingsStore(s => s.language)
  const doc = docs[language] ?? docs.en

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
          <p className="text-sm text-fg-secondary leading-relaxed">{doc.intro}</p>
          {doc.sections.map((s, i) => (
            <div key={i}>
              <h3 className="text-sm font-semibold text-fg-primary mb-2">{s.heading}</h3>
              <ul className="space-y-1.5">
                {s.body.map((line, j) => (
                  <li key={j} className="flex gap-2 text-xs text-fg-secondary leading-relaxed">
                    <span className="text-accent-blue shrink-0">•</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
