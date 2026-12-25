import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, Puzzle } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { containersOf, isVisible, menuOf, visibleViews, type Command, type ViewContainer } from '@/extensions/contributions'
import { hostOf, useHostsStore } from '@/extensions/host'
import { useContextStore } from '@/extensions/when'
import { useEditorStore, type OpenFile } from '@/stores/editorStore'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'

/** What extensions show: their panels at the sides and below, their tabs, their lists. */

/** "$(sync) Text" with the icons that Monaco's font brings. */
export function IconText({ text }: { text: string }) {
  return <>{text.split(/(\$\([\w~-]+\))/).map((part, i) => {
    const [, name, spin] = /^\$\(([\w-]+)(~spin)?\)$/.exec(part) ?? []
    return name ? <span key={i} className={`codicon codicon-${name} ${spin ? 'codicon-modifier-spin' : ''}`} style={{ fontSize: 'inherit' }} /> : part
  })}</>
}

/** An extension's icon: one of Monaco's ("$(window)") or a file of its own, painted with the text's colour. */
export function ExtensionIcon({ id, icon, size, mask = true }: { id: string; icon?: string; size: number; mask?: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  const name = /^\$\(([\w-]+)\)$/.exec(icon ?? '')?.[1]
  useEffect(() => { setUrl(null); if (icon && !name) void window.codegravity.extIcon(id, icon).then(setUrl) }, [id, icon, name])
  if (name) return <span className={`codicon codicon-${name}`} style={{ fontSize: size }} />
  if (!url) return <Puzzle size={size} strokeWidth={1.5} />
  if (!mask) return <img src={url} alt="" style={{ width: size, height: size }} />
  return <span style={{ width: size, height: size, backgroundColor: 'currentColor', mask: `url("${url}") center / contain no-repeat` }} />
}

export function CommandButton({ command, args }: { command: Command; args?: unknown[] }) {
  return (
    <button
      onClick={() => void hostOf(command.extension.id)?.run(command.id, args)}
      title={command.title}
      className="flex items-center gap-1 p-1 rounded text-[11px] text-fg-secondary hover:text-fg-primary hover:bg-bg-tertiary"
    >
      {command.icon ? <ExtensionIcon id={command.extension.id} icon={command.icon} size={14} /> : command.title.replace(/^[^:]+: /, '')}
    </button>
  )
}

/** The panels that extensions have added to one side, only those that apply now. */
export function useContainers(place: ViewContainer['place']): ViewContainer[] {
  const installed = useExtensionsStore(s => s.installed)
  const off = useSettingsStore(s => s.disabledExtensions)
  useContextStore()
  return installed.filter(e => e.code && !off.includes(e.id)).flatMap(containersOf).filter(c => c.place === place && isVisible(c))
}

function WebFrame({ extensionId, handle, visible }: { extensionId: string; handle: string; visible: boolean }) {
  const url = useHostsStore(s => s.pages[`${extensionId}:${handle}`])
  const ref = useRef<HTMLIFrameElement>(null)
  useEffect(() => ref.current ? hostOf(extensionId)?.attach(handle, ref.current) : undefined, [extensionId, handle, !!url])
  if (!url) return visible ? <Waiting /> : null
  return (
    <iframe
      ref={ref}
      src={url}
      title={extensionId}
      sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-pointer-lock"
      allow="clipboard-read; clipboard-write; autoplay; microphone; local-network-access; loopback-network"
      className="w-full h-full border-0"
      style={{ display: visible ? 'block' : 'none', colorScheme: 'normal' }}
    />
  )
}

function Waiting() {
  return <div className="flex h-full items-center justify-center"><Loader2 size={16} className="animate-spin text-fg-muted" /></div>
}

function WebView({ container, id, name, visible }: { container: ViewContainer; id: string; name: string; visible: boolean }) {
  const t = useT()
  const extensionId = container.extension.id
  const status = useHostsStore(s => s.status[extensionId])
  const error = useHostsStore(s => s.errors[extensionId])
  const [handle, setHandle] = useState('')

  useEffect(() => {
    if (!visible || handle || status === 'failed' || status === 'needsNode') return
    let stale = false
    void hostOf(extensionId)?.start().then(running => running && hostOf(extensionId)!.call('view/open', { id, title: name }))
      .then(res => { if (!stale && res) setHandle(res.handle) }).catch(() => {})
    return () => { stale = true }
  }, [visible, handle, status, extensionId, id, name])
  // Its process is another one: the page of before is gone.
  useEffect(() => { if (status === 'starting' || !status) setHandle('') }, [status])
  useEffect(() => { if (handle) hostOf(extensionId)?.tell('view/visible', { id, visible }) }, [handle, visible, extensionId, id])

  if (status === 'failed' || status === 'needsNode') {
    if (!visible) return null
    return (
      <div className="p-4 space-y-3 text-xs text-fg-secondary">
        <p>{status === 'needsNode' ? t('extensions.needsNode') : renderMessage(t, error ?? '')}</p>
        <button onClick={() => useEditorStore.getState().setLeftPanel('extensions')} className="px-3 py-1.5 rounded bg-accent-blue text-white hover:bg-accent-blue-hover">{t('activity.extensions')}</button>
      </div>
    )
  }
  return handle ? <WebFrame extensionId={extensionId} handle={handle} visible={visible} /> : visible ? <Waiting /> : null
}

interface TreeNode { key: string; label: string; description?: string; tooltip?: string; state: number; command: boolean; icon?: string }

function TreeLevel({ extensionId, view, node, depth }: { extensionId: string; view: string; node: string | null; depth: number }) {
  const [children, setChildren] = useState<TreeNode[] | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  useEffect(() => { void hostOf(extensionId)?.call<TreeNode[]>('tree/children', { id: view, node }).then(setChildren, () => setChildren([])) }, [extensionId, view, node])
  if (!children) return depth ? null : <Waiting />
  return <>{children.map(c => {
    const expanded = open[c.key] ?? c.state === 2
    return (
      <div key={c.key}>
        <button
          title={c.tooltip ?? c.label}
          onClick={() => { if (c.state) setOpen({ ...open, [c.key]: !expanded }); if (c.command) void hostOf(extensionId)?.call('tree/run', { id: view, node: c.key }).catch(() => {}) }}
          className="flex items-center gap-1 w-full py-0.5 pr-2 text-xs text-left text-fg-primary hover:bg-bg-tertiary"
          style={{ paddingLeft: 8 + depth * 12 }}
        >
          {c.state ? expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : <span className="w-3 shrink-0" />}
          {c.icon && <span className={`codicon codicon-${c.icon}`} style={{ fontSize: 14 }} />}
          <span className="truncate">{c.label} <span className="text-fg-muted">{c.description}</span></span>
        </button>
        {!!c.state && expanded && <TreeLevel extensionId={extensionId} view={view} node={c.key} depth={depth + 1} />}
      </div>
    )
  })}</>
}

function Tree({ extensionId, view }: { extensionId: string; view: string }) {
  const t = useT()
  const version = useHostsStore(s => s.trees[view])
  const message = useHostsStore(s => s.treeMessages[view])
  const status = useHostsStore(s => s.status[extensionId])
  const error = useHostsStore(s => s.errors[extensionId])
  useEffect(() => { void hostOf(extensionId)?.start() }, [extensionId])
  if (status === 'failed' || status === 'needsNode') return <p className="p-3 text-xs text-fg-secondary">{status === 'needsNode' ? t('extensions.needsNode') : renderMessage(t, error ?? '')}</p>
  return (
    <div className="h-full overflow-y-auto py-1">
      {message && <p className="px-3 py-1 text-xs text-fg-secondary">{message}</p>}
      {status === 'running' && version ? <TreeLevel key={version} extensionId={extensionId} view={view} node={null} depth={0} /> : !message && <Waiting />}
    </div>
  )
}

/** Stays mounted once opened, though hidden: taking a page out of the window would restart it. */
function Container({ container, visible }: { container: ViewContainer; visible: boolean }) {
  const views = visibleViews(container)
  return (
    <div className="flex flex-col h-full min-h-0" style={{ display: visible ? undefined : 'none' }}>
      {views.map(v => {
        const actions = menuOf(container.extension, 'view/title', { view: v.id }).filter(m => m.group === 'navigation')
        const single = views.length === 1
        return (
          <div key={v.id} data-view={v.id} className="flex flex-col flex-1 min-h-0">
            {(!single || container.place === 'left' || actions.length > 0) && (
              <div className="flex items-center gap-1 h-8 px-3 shrink-0 border-b border-border-color">
                <span className="flex-1 truncate text-[11px] uppercase tracking-wider text-fg-secondary">{single ? container.title : v.name}</span>
                {actions.map(m => <CommandButton key={m.command.id} command={m.command} />)}
              </div>
            )}
            <div className="flex-1 min-h-0">
              {v.type === 'webview' ? <WebView container={container} id={v.id} name={v.name} visible={visible} /> : visible && <Tree extensionId={container.extension.id} view={v.id} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** All the panels of one side: the one in front, and the others that have been opened, hidden. */
export function ContainerStack({ containers, active }: { containers: ViewContainer[]; active: string }) {
  const [opened, setOpened] = useState<string[]>([])
  useEffect(() => { if (active && !opened.includes(active)) setOpened([...opened, active]) }, [active, opened])
  return <>{containers.filter(c => c.key === active || opened.includes(c.key)).map(c => <Container key={c.key} container={c} visible={c.key === active} />)}</>
}

export function WebviewTab({ file, visible }: { file: OpenFile; visible: boolean }) {
  const [, extensionId, handle] = file.path.split(':')
  return <WebFrame extensionId={extensionId} handle={handle} visible={visible} />
}

/** Tabs above the right and the bottom panels, which only appear when an extension adds something there. */
export function PanelTabs({ tabs, active, onPick }: { tabs: { key: string; label: string; onClose?: () => void }[]; active: string; onPick: (key: string) => void }) {
  return (
    <div className="flex items-stretch h-8 shrink-0 overflow-x-auto bg-bg-secondary border-b border-border-color" role="tablist">
      {tabs.map(tab => (
        <button
          key={tab.key}
          role="tab"
          aria-selected={tab.key === active}
          onClick={() => onPick(tab.key)}
          onAuxClick={e => { if (e.button === 1) tab.onClose?.() }}
          className={`px-3 text-[11px] whitespace-nowrap border-b-2 ${tab.key === active ? 'text-fg-primary border-accent-blue' : 'text-fg-secondary border-transparent hover:text-fg-primary'}`}
        >
          {tab.label}
          {tab.onClose && <span onClick={e => { e.stopPropagation(); tab.onClose!() }} className="ml-1.5 opacity-60 hover:opacity-100">×</span>}
        </button>
      ))}
    </div>
  )
}
