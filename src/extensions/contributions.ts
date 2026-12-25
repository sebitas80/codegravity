import type { InstalledExtension } from '@/stores/extensionsStore'
import { matches } from './when'

/** What extensions add to the interface, read from their package.json. */

export interface ViewContainer {
  /** The extension's id and the container's. */
  key: string
  extension: InstalledExtension
  title: string
  icon: string
  place: 'left' | 'right' | 'bottom'
  when?: string
  views: { id: string; name: string; type: 'webview' | 'tree'; when?: string }[]
}

export interface Command { extension: InstalledExtension; id: string; title: string; icon?: string; enablement?: string }

const list = (value: unknown): any[] => Array.isArray(value) ? value : []
const PLACES = { activitybar: 'left', secondarySidebar: 'right', panel: 'bottom' } as const

export function containersOf(extension: InstalledExtension): ViewContainer[] {
  const { viewsContainers = {}, views = {} } = extension.contributes
  const viewsOf = (id: string) => list(views[id]).map(v => ({ id: v.id, name: extension.text(v.name), type: v.type === 'webview' ? 'webview' as const : 'tree' as const, when: v.when }))
  const own = (Object.keys(PLACES) as (keyof typeof PLACES)[]).flatMap(place => list(viewsContainers[place]).map(c => ({
    key: `${extension.id}/${c.id}`, extension, title: extension.text(c.title), icon: String(c.icon ?? ''), place: PLACES[place], when: c.when, views: viewsOf(c.id)
  })))
  const known = new Set(Object.values(viewsContainers).flatMap(list).map(c => c.id))
  // Views meant for VS Code's own panels (its explorer, its source control) go together in one of their own.
  const guests = Object.keys(views).filter(id => !known.has(id)).flatMap(viewsOf)
  if (guests.length) own.push({ key: `${extension.id}/~`, extension, title: extension.name, icon: '', place: 'left', when: undefined, views: guests })
  return own
}

export const visibleViews = (container: ViewContainer) => container.views.filter(v => matches(v.when))
export const isVisible = (container: ViewContainer) => matches(container.when) && visibleViews(container).length > 0

export function commandsOf(extension: InstalledExtension): Command[] {
  return list(extension.contributes.commands).filter(c => typeof c?.command === 'string').map(c => {
    const icon = typeof c.icon === 'string' ? c.icon : c.icon?.dark
    const category = extension.text(c.category), title = extension.text(c.title)
    return { extension, id: c.command, title: category ? `${category}: ${title}` : title, icon, enablement: c.enablement }
  })
}

export interface MenuEntry { command: Command; group: string; order: number }

/** The commands of one of VS Code's menus, such as "view/title", that apply now. */
export function menuOf(extension: InstalledExtension, menu: string, extra: Record<string, unknown> = {}): MenuEntry[] {
  const commands = new Map(commandsOf(extension).map(c => [c.id, c]))
  return list(extension.contributes.menus?.[menu])
    .filter(m => commands.has(m.command) && matches(m.when, extra) && matches(commands.get(m.command)!.enablement, extra))
    .map(m => {
      const [group, order] = String(m.group ?? '').split('@')
      return { command: commands.get(m.command)!, group, order: Number(order ?? 0) }
    })
    .sort((a, b) => a.order - b.order)
}

export function paletteOf(extension: InstalledExtension): Command[] {
  const conditions = new Map(list(extension.contributes.menus?.commandPalette).map(m => [m.command, m.when]))
  return commandsOf(extension).filter(c => matches(c.enablement) && matches(conditions.get(c.id)))
}

const NAMES: Record<string, string> = { escape: 'escape', esc: 'escape', ' ': 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', control: 'ctrl', meta: 'cmd' }
/** A key press written as in a package.json: "ctrl+shift+y". */
export function keyName(e: KeyboardEvent): string {
  // With modifiers what counts is the key's place, as in VS Code: Alt or AltGr may turn it into another character.
  const letter = /^(?:Key|Digit)(.)$/.exec(e.code)?.[1]
  const key = (letter ?? e.key).toLowerCase()
  return normalize([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', e.metaKey && 'cmd', NAMES[key] ?? key].filter(Boolean).join('+'))
}
function normalize(keys: string): string {
  const parts = keys.toLowerCase().split('+').map(k => NAMES[k] ?? k)
  const main = parts.pop()!
  return [...['ctrl', 'shift', 'alt', 'cmd'].filter(m => parts.includes(m)), main].join('+')
}

export interface Keybinding { extension: InstalledExtension; keys: string[]; command: string; args?: unknown; when?: string }
export function keybindingsOf(extension: InstalledExtension): Keybinding[] {
  const system = navigator.userAgent.includes('Windows') ? 'win' : navigator.userAgent.includes('Mac') ? 'mac' : 'linux'
  return [extension.contributes.keybindings ?? []].flat().flatMap((k: any) => {
    const keys = k?.[system] ?? k?.key
    return typeof keys === 'string' && k.command ? [{ extension, keys: keys.trim().split(/\s+/).map(normalize), command: k.command, args: k.args, when: k.when }] : []
  })
}
