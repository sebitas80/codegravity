import { useExtensionsStore } from '@/stores/extensionsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { loadMonacoPane } from '@/lib/loadMonaco'
import { enabledExtensions } from './languageIds'

export interface HostTheme { kind: 'dark' | 'light'; variables: Record<string, string> }

/** VS Code's colours that Monaco doesn't have, taken from the app's own. */
const FROM_APP: Record<string, string> = {
  'sideBar-background': 'bg-secondary', 'sideBar-foreground': 'fg-primary', 'sideBar-border': 'border', 'sideBarTitle-foreground': 'fg-secondary', 'sideBarSectionHeader-background': 'bg-secondary', 'sideBarSectionHeader-foreground': 'fg-primary', 'sideBarSectionHeader-border': 'border',
  'activityBar-background': 'bg-secondary', 'activityBar-foreground': 'fg-primary', 'activityBarBadge-background': 'accent-blue', 'panel-background': 'bg-primary', 'panel-border': 'border', 'panelTitle-activeForeground': 'fg-primary', 'panelTitle-inactiveForeground': 'fg-secondary', 'panelTitle-activeBorder': 'accent-blue',
  'tab-activeBackground': 'bg-primary', 'tab-activeForeground': 'fg-primary', 'tab-inactiveBackground': 'bg-tertiary', 'tab-inactiveForeground': 'fg-secondary', 'tab-border': 'border', 'editorGroup-border': 'border', 'editorGroupHeader-tabsBackground': 'bg-secondary',
  'statusBar-background': 'statusbar-bg', 'statusBar-foreground': 'statusbar-fg', 'titleBar-activeBackground': 'bg-secondary', 'titleBar-activeForeground': 'fg-primary', 'terminal-background': 'bg-primary', 'terminal-foreground': 'fg-primary', 'terminal-border': 'border',
  'notifications-background': 'bg-secondary', 'notifications-foreground': 'fg-primary', 'notifications-border': 'border', 'settings-headerForeground': 'fg-primary', 'button-secondaryBackground': 'bg-tertiary', 'button-secondaryForeground': 'fg-primary', 'button-secondaryHoverBackground': 'border',
  'textLink-foreground': 'accent-blue', 'textLink-activeForeground': 'accent-blue-hover', 'gitDecoration-addedResourceForeground': 'success', 'gitDecoration-modifiedResourceForeground': 'accent-blue', 'gitDecoration-deletedResourceForeground': 'error', 'testing-iconPassed': 'success', 'testing-iconFailed': 'error', 'commandCenter-border': 'border', 'chat-requestBorder': 'border'
}
const TERMINAL = { Black: '#000000', Red: '#cd3131', Green: '#0dbc79', Yellow: '#e5e510', Blue: '#2472c8', Magenta: '#bc3fbc', Cyan: '#11a8cd', White: '#e5e5e5', BrightBlack: '#666666', BrightRed: '#f14c4c', BrightGreen: '#23d18b', BrightYellow: '#f5f543', BrightBlue: '#3b8eea', BrightMagenta: '#d670d6', BrightCyan: '#29b8db', BrightWhite: '#e5e5e5' }

/** The colours in use, with the names that extensions' pages know them by. */
export async function hostTheme(): Promise<HostTheme> {
  const kind = useSettingsStore.getState().theme === 'light' ? 'light' : 'dark'
  const theme = useExtensionsStore.getState().theme
  const variables: Record<string, string> = {}
  // Monaco writes its colours, which are most of VS Code's, in a style sheet.
  await loadMonacoPane()
  const { editor } = await import('monaco-editor')
  editor.setTheme((await import('./useMonacoTheme')).defineMonacoTheme())
  if (!document.querySelector('.monaco-colors')) editor.create(document.createElement('div')).dispose()
  for (const sheet of document.querySelectorAll('.monaco-colors')) for (const [, name, value] of sheet.textContent!.matchAll(/(--vscode-[\w-]+): *([^;}]+)/g)) variables[name] = value.trim()
  const app = getComputedStyle(document.documentElement)
  const own = (name: string) => app.getPropertyValue(`--${name}`).trim()
  for (const [name, from] of Object.entries(FROM_APP)) if (theme || !variables[`--vscode-${name}`]) variables[`--vscode-${name}`] = own(from)
  for (const [name, value] of Object.entries(TERMINAL)) variables[`--vscode-terminal-ansi${name}`] = value
  for (const e of enabledExtensions()) for (const c of [e.contributes.colors ?? []].flat()) if (typeof c?.defaults?.[kind] === 'string') variables[`--vscode-${String(c.id).replace(/\./g, '-')}`] = c.defaults[kind].startsWith('#') ? c.defaults[kind] : variables[`--vscode-${c.defaults[kind].replace(/\./g, '-')}`] ?? ''
  for (const [name, value] of Object.entries(theme?.colors ?? {})) variables[`--vscode-${name.replace(/\./g, '-')}`] = value
  Object.assign(variables, {
    '--vscode-font-family': "'Segoe UI', system-ui, sans-serif", '--vscode-font-size': '13px', '--vscode-font-weight': 'normal',
    '--vscode-editor-font-family': 'Consolas, "Courier New", monospace', '--vscode-editor-font-size': '13px', '--vscode-editor-font-weight': 'normal'
  })
  return { kind, variables }
}
