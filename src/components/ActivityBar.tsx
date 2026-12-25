import { Files, FlaskConical, Bug, Search, History, GitBranch, Puzzle, Bot, TerminalSquare, Settings } from 'lucide-react'
import { useEditorStore, type LeftPanel } from '@/stores/editorStore'
import { useT } from '@/i18n/useT'
import type { TranslationKey } from '@/i18n/translations'
import { useHostsStore } from '@/extensions/host'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { ExtensionIcon, useContainers } from './ExtensionViews'

const TOP_ITEMS: { id: LeftPanel; icon: React.ElementType; labelKey: TranslationKey }[] = [
  { id: 'explorer',    icon: Files,     labelKey: 'activity.explorer'      },
  { id: 'search',      icon: Search,    labelKey: 'activity.search'        },
  { id: 'agentRecord', icon: History,   labelKey: 'activity.agentRecord'   },
  { id: 'git',         icon: GitBranch, labelKey: 'activity.sourceControl' },
  { id: 'extensions',  icon: Puzzle,    labelKey: 'activity.extensions'    }
]

/** These two only appear once an extension can do something there. */
const DEBUG = { id: 'debug', icon: Bug, labelKey: 'debug.title' } as const
const TESTS = { id: 'tests', icon: FlaskConical, labelKey: 'tests.title' } as const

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
  const containers      = useContainers('left')
  const badges          = useHostsStore(s => s.badges)
  const hasTests        = useHostsStore(s => s.tests.length > 0)
  const hasDebuggers    = useExtensionsStore(s => s.installed.some(e => e.code && e.contributes.debuggers))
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
      <div className="flex flex-col items-center gap-0.5 flex-1 min-h-0 overflow-y-auto pt-1">
        {[...TOP_ITEMS, ...(hasDebuggers ? [DEBUG] : []), ...(hasTests ? [TESTS] : [])].map(({ id, icon: Icon, labelKey }) => (
          <BarBtn
            key={id}
            active={leftPanel === id}
            onClick={() => setLeftPanel(leftPanel === id ? null : id)}
            title={t(labelKey)}
          >
            <Icon size={20} strokeWidth={1.5} />
          </BarBtn>
        ))}
        {containers.map(c => {
          const badge = c.views.map(v => badges[v.id]?.value).find(Boolean)
          return (
            <BarBtn key={c.key} active={leftPanel === `view:${c.key}`} onClick={() => setLeftPanel(leftPanel === `view:${c.key}` ? null : `view:${c.key}`)} title={c.title}>
              <ExtensionIcon id={c.extension.id} icon={c.icon} size={20} />
              {badge && <span className="absolute right-0.5 bottom-0.5 min-w-[14px] px-0.5 rounded-full bg-accent-blue text-white text-[9px] leading-[14px]">{badge}</span>}
            </BarBtn>
          )
        })}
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
