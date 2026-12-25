import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, MoreHorizontal, Puzzle } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { renderMessage } from '@/i18n/message'
import { containersOf, isVisible, menuItems, menuOf, visibleViews, welcomeOf, type Command, type ViewContainer } from '@/extensions/contributions'
import { hostOf, runAnywhere, useHostsStore } from '@/extensions/host'
import { useContextStore } from '@/extensions/when'
import { useEditorStore, type OpenFile } from '@/stores/editorStore'
import { useExtensionsStore, type InstalledExtension } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import ContextMenu, { type ContextMenuEntry } from './ContextMenu'
import FileIcon from './FileIcon'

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
  const url = useHostsStore(s => s.pages[`${hostOf(extensionId)?.id}:${handle}`])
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
    void hostOf(extensionId)?.start(extensionId).then(running => running && hostOf(extensionId)!.call('view/open', { id, title: name }))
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

interface TreeNode { key: string; label: string; description?: string; tooltip?: string; state: number; command: boolean; context?: string; icon?: string; color?: string; picture?: string; file?: string; checked?: boolean }

function TreeLevel({ extension, view, node, depth, version }: { extension: InstalledExtension; view: string; node: string | null; depth: number; version: number }) {
  const [children, setChildren] = useState<TreeNode[] | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<{ x: number; y: number; node: TreeNode } | null>(null)
  const reveal = useHostsStore(s => s.reveals[view])
  const row = useRef<HTMLDivElement>(null)
  const host = hostOf(extension.id)
  useEffect(() => {
    let stale = false
    void host?.call<TreeNode[]>('tree/children', { id: view, node }).then(list => { if (!stale) setChildren(list) }, () => { if (!stale) setChildren([]) })
    return () => { stale = true }
  }, [host, view, node, version])
  useEffect(() => { if (reveal) setOpen(now => ({ ...now, ...Object.fromEntries(reveal.keys.slice(0, -1).map(k => [k, true])) })) }, [reveal])
  useEffect(() => { if (reveal && children?.some(c => c.key === reveal.keys.at(-1))) row.current?.scrollIntoView({ block: 'nearest' }) }, [reveal, children])
  if (!children) return depth ? null : <Waiting />
  const entries = (n: TreeNode) => menuOf(extension, 'view/item/context', { view, viewItem: n.context })
  const run = (command: string, n: TreeNode) => host?.tell('tree/command', { id: view, node: n.key, command })
  return <>
    {children.map(c => {
      const expanded = open[c.key] ?? c.state === 2, selected = reveal?.select && reveal.keys.at(-1) === c.key
      return (
        <div key={c.key}>
          <div
            ref={selected ? row : undefined}
            className={`flex items-center gap-1 pr-2 text-xs text-fg-primary group hover:bg-bg-tertiary ${selected ? 'bg-bg-selection' : ''}`} style={{ paddingLeft: 8 + depth * 12 }}
            onContextMenu={e => { e.preventDefault(); if (entries(c).some(m => !m.group.startsWith('inline'))) setMenu({ x: e.clientX, y: e.clientY, node: c }) }}
          >
            {c.checked !== undefined && <input type="checkbox" checked={c.checked} aria-label={c.label} onChange={e => host?.tell('tree/check', { id: view, node: c.key, checked: e.target.checked })} />}
            <button
              title={c.tooltip ?? c.label} className="flex items-center gap-1 flex-1 min-w-0 py-0.5 text-left"
              onClick={() => { if (c.state) { setOpen({ ...open, [c.key]: !expanded }); host?.tell('tree/opened', { id: view, node: c.key, open: !expanded }) } void host?.call('tree/run', { id: view, node: c.key }).catch(() => {}) }}
            >
              {c.state ? expanded ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" /> : <span className="w-3 shrink-0" />}
              {c.picture ? <img src={c.picture} alt="" className="w-3.5 h-3.5 shrink-0" /> : c.file !== undefined ? <FileIcon name={c.file || c.label} folder={c.icon === 'folder'} open={expanded} size={14} className="shrink-0" /> : c.icon && <span className={`codicon codicon-${c.icon}`} style={{ fontSize: 14, color: c.color && `var(--vscode-${c.color.replace(/\./g, '-')})` }} />}
              <span className="truncate">{c.label} <span className="text-fg-muted">{c.description}</span></span>
            </button>
            <span className="hidden group-hover:flex shrink-0">
              {entries(c).filter(m => m.group.startsWith('inline')).map(m => (
                <button key={m.command.id} title={m.command.title} onClick={() => run(m.command.id, c)} className="p-0.5 text-fg-secondary hover:text-fg-primary">{m.command.icon ? <ExtensionIcon id={extension.id} icon={m.command.icon} size={13} /> : m.command.short}</button>
              ))}
            </span>
          </div>
          {!!c.state && expanded && <TreeLevel extension={extension} view={view} node={c.key} depth={depth + 1} version={version} />}
        </div>
      )
    })}
    {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menuItems(entries(menu.node).filter(m => !m.group.startsWith('inline')), command => run(command, menu.node))} />}
    {!depth && !children.length && <Welcome extension={extension} view={view} />}
  </>
}

/** Follows a link of an extension's text: a page, or a command. */
function follow(target: string, extensionId?: string) {
  if (!target.startsWith('command:')) { if (/^https?:/.test(target)) window.open(target); return }
  const [id, query] = target.slice(8).split('?')
  let args: unknown[] = []
  try { args = query ? [JSON.parse(decodeURIComponent(query))].flat() : [] } catch { /* none */ }
  runAnywhere(id, args, extensionId)
}
/** A text with "[links](https://…)" and icons in it. */
export function LinkedText({ text, extensionId }: { text: string; extensionId?: string }) {
  return <>{text.split(/(\[[^\]]+\]\([^)]+\))/).map((part, j) => { const link = /^\[([^\]]+)\]\(([^)\s]+)/.exec(part); return link ? <button key={j} onClick={() => follow(link[2], extensionId)} className="text-accent-blue hover:underline">{link[1]}</button> : <IconText key={j} text={part} /> })}</>
}

/** "[Do it](command:some.command)": alone in its line it's a button, and in the middle of one, a link. */
function Welcome({ extension, view }: { extension: InstalledExtension; view: string }) {
  useContextStore()
  return (
    <div className="px-4 py-2 space-y-2 text-xs leading-relaxed text-fg-secondary">
      {welcomeOf(extension, view).flatMap(w => w.text.split('\n')).map((line, i) => {
        const only = /^\s*\[([^\]]+)\]\(([^)\s]+)[^)]*\)\s*$/.exec(line)
        if (only) return <button key={i} onClick={() => follow(only[2], extension.id)} className="block w-full px-3 py-1.5 rounded bg-accent-blue text-white hover:bg-accent-blue-hover"><IconText text={only[1]} /></button>
        return line.trim() && <p key={i}><LinkedText text={line} extensionId={extension.id} /></p>
      })}
    </div>
  )
}

function Tree({ extension, view }: { extension: InstalledExtension; view: string }) {
  const t = useT()
  const { id } = extension
  const version = useHostsStore(s => s.trees[view])
  const message = useHostsStore(s => s.treeTexts[view]?.message)
  const status = useHostsStore(s => s.status[id])
  const error = useHostsStore(s => s.errors[id])
  useEffect(() => { void hostOf(id)?.start(id) }, [id])
  if (status === 'failed' || status === 'needsNode') return <p className="p-3 text-xs text-fg-secondary">{status === 'needsNode' ? t('extensions.needsNode') : renderMessage(t, error ?? '')}</p>
  return (
    <div className="h-full overflow-y-auto py-1">
      {message && <p className="px-3 py-1 text-xs text-fg-secondary">{message}</p>}
      {status !== 'running' ? <Waiting /> : version ? <TreeLevel extension={extension} view={view} node={null} depth={0} version={version} /> : !message && <Welcome extension={extension} view={view} />}
    </div>
  )
}

/** Stays mounted once opened, though hidden: taking a page out of the window would restart it. */
function Container({ container, visible }: { container: ViewContainer; visible: boolean }) {
  const t = useT()
  const views = visibleViews(container)
  const texts = useHostsStore(s => s.treeTexts)
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null)
  return (
    <div className="flex flex-col h-full min-h-0" style={{ display: visible ? undefined : 'none' }}>
      {views.map(v => {
        const all = menuOf(container.extension, 'view/title', { view: v.id }), actions = all.filter(m => m.group === 'navigation'), more = all.filter(m => m.group !== 'navigation'), text = texts[v.id]
        const single = views.length === 1
        return (
          <div key={v.id} data-view={v.id} className="flex flex-col flex-1 min-h-0">
            {(!single || container.place === 'left' || all.length > 0) && (
              <div className="flex items-center gap-1 h-8 px-3 shrink-0 border-b border-border-color">
                <span className="flex-1 truncate text-[11px] uppercase tracking-wider text-fg-secondary">{text?.title ?? (single ? container.title : v.name)} <span className="normal-case text-fg-muted">{text?.description}</span></span>
                {actions.map(m => <CommandButton key={m.command.id} command={m.command} />)}
                {more.length > 0 && <button onClick={e => setMenu({ x: e.clientX, y: e.clientY, items: menuItems(more, runAnywhere) })} title={t('explorer.moreActions')} className="p-1 rounded text-fg-secondary hover:text-fg-primary hover:bg-bg-tertiary"><MoreHorizontal size={14} /></button>}
              </div>
            )}
            <div className="flex-1 min-h-0">
              {v.type === 'webview' ? <WebView container={container} id={v.id} name={v.name} visible={visible} /> : visible && <Tree extension={container.extension} view={v.id} />}
            </div>
          </div>
        )
      })}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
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
