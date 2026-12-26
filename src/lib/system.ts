export const isWindows = navigator.userAgent.includes('Windows')
export const isMac = navigator.userAgent.includes('Mac')

/** A shortcut as this system writes it: Ctrl+S, or ⌘S on a Mac. There, Ctrl works too. */
export function shownKeys(keys: string): string {
  // Cmd+` is macOS's own: it goes from one window to another.
  if (!isMac || keys.includes('`')) return keys
  return keys.replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧').replace(/Alt\+/g, '⌥')
}
