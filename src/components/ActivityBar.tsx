import { Files, Search, History, GitBranch, Puzzle, Bot, TerminalSquare, Settings } from 'lucide-react'
import { useEditorStore, type LeftPanel } from '@/stores/editorStore'
import { useT } from '@/i18n/useT'
import type { TranslationKey } from '@/i18n/translations'

const TOP_ITEMS: { id: LeftPanel; icon: React.ElementType; labelKey: TranslationKey }[] = [
  { id: 'explorer',    icon: Files,     labelKey: 'activity.explorer'      },
  { id: 'search',      icon: Search,    labelKey: 'activity.search'        },
  { id: 'agentRecord', icon: History,   labelKey: 'activity.agentRecord'   },
  { id: 'git',         icon: GitBranch, labelKey: 'activity.sourceControl' },
  { id: 'extensions',  icon: Puzzle,    labelKey: 'activity.extensions'    }
]

function BarBtn({
  active, onClick, title, color = '#007acc', children
}: {
  active: boolean
  onClick: () => void
  title: string
  color?: string
  children: React.ReactNode
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`relative w-10 h-10 flex items-center justify-center rounded transition-colors ${
        active ? 'text-fg-primary' : 'text-fg-secondary hover:text-fg-primary hover:bg-bg-tertiary'
      }`}
    >
      {active && (
        <span
          className="absolute left-0 top-2 bottom-2 w-[2px] rounded-r"
          style={{ backgroundColor: color }}
        />
      )}
      {children}
    </button>
  )
}

export default function ActivityBar() {
  const t = useT()
  const leftPanel       = useEditorStore(s => s.leftPanel)
  const agentPanelOpen  = useEditorStore(s => s.agentPanelOpen)
  const terminalVisible = useEditorStore(s => s.terminalVisible)
  const settingsOpen    = useEditorStore(s => s.settingsOpen)
  const setLeftPanel    = useEditorStore(s => s.setLeftPanel)
  const toggleAgent     = useEditorStore(s => s.toggleAgentPanel)
  const toggleTerminal  = useEditorStore(s => s.toggleTerminal)
  const setSettingsOpen = useEditorStore(s => s.setSettingsOpen)

  return (
    <div className="w-12 shrink-0 bg-bg-secondary border-r border-border-color flex flex-col items-center py-1">
      {/* Top: left-panel toggles */}
      <div className="flex flex-col items-center gap-0.5 flex-1 pt-1">
        {TOP_ITEMS.map(({ id, icon: Icon, labelKey }) => (
          <BarBtn
            key={id}
            active={leftPanel === id}
            onClick={() => setLeftPanel(leftPanel === id ? null : id)}
            title={t(labelKey)}
          >
            <Icon size={20} strokeWidth={1.5} />
          </BarBtn>
        ))}
      </div>

      {/* Bottom: terminal + agent toggles, settings below */}
      <div className="flex flex-col items-center gap-0.5 pb-2">
        <BarBtn
          active={terminalVisible}
          onClick={toggleTerminal}
          title={t('activity.terminal')}
          color="#4ec9b0"
        >
          <TerminalSquare size={20} strokeWidth={1.5} />
        </BarBtn>

        <BarBtn
          active={agentPanelOpen}
          onClick={toggleAgent}
          title={t('activity.agentPanel')}
          color="#007acc"
        >
          <Bot size={20} strokeWidth={1.5} />
        </BarBtn>

        <BarBtn
          active={settingsOpen}
          onClick={() => setSettingsOpen(!settingsOpen)}
          title={t('activity.settings')}
        >
          <Settings size={20} strokeWidth={1.5} />
        </BarBtn>
      </div>
    </div>
  )
}
