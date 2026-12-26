import { useEffect, useState } from 'react'
import { useExtensionsStore } from '@/stores/extensionsStore'
import { loadMonacoPane } from '@/lib/loadMonaco'
import { useEditorStore } from '@/stores/editorStore'
import { useUpdateStore } from '@/stores/updateStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { useLiveServerStore } from '@/stores/liveServerStore'
import { selectFolder, saveConfig } from '@/services/ipc-client'
import { activeEditor, editorAction, editorTrigger } from '@/lib/monacoRef'
import { runInTerminal } from '@/lib/terminalRef'
import { buildRunCommand } from '@/utils/runCommand'
import { relativeTo } from '@/utils/path'
import Dialog from './Dialog'
import { useT } from '@/i18n/useT'
import { translate } from '@/i18n/translate'
import { shownKeys } from '@/lib/system'

/** Opens in the browser: the app never navigates away from itself. */
const REPOSITORY_URL = 'https://github.com/sebitas80/codegravity'

type MenuItem =
  | { label: string; shortcut?: string; onClick?: () => void; disabled?: boolean }
  | { separator: true }

interface Menu { label: string; items: MenuItem[] }

function activePath() {
  const st = useEditorStore.getState()
  return st.activePane === 'split' ? st.splitActiveFilePath : st.activeFilePath
}

const openPalette = () => useEditorStore.setState({ paletteOpen: true })

function saveActive() {
  const path = activePath()
  if (path) void useEditorStore.getState().saveFile(path)
}

/**
 * Backs both "Run Without Debugging" and "Start Debugging" — this runs the active file in
 * the integrated terminal (or, for HTML, opens it with Live Server); it isn't a real
 * step-through debugger (no breakpoints/watch/call stack — that would need a per-language
 * Debug Adapter Protocol integration). Python is the one case where 'debug' is genuinely
 * different: it drops into an interactive pdb session instead of a plain run.
 */
async function runActiveFile(mode: 'run' | 'debug') {
  const editorState = useEditorStore.getState()
  const active = editorState.openFiles.find(f => f.path === activePath())
  if (!active) return
  // What runs is the file on disk: without saving first, it would be the previous version.
  if (active.isDirty && !await editorState.saveFile(active.path)) return

  if (/\.html?$/i.test(active.name)) {
    const workspacePath = useSettingsStore.getState().workspacePath
    void useLiveServerStore.getState().start(workspacePath, relativeTo(workspacePath, active.path))
    return
  }

  const command = buildRunCommand(active.path, mode)
  if (!command) return

  if (!editorState.terminalVisible) editorState.setTerminalVisible(true)
  runInTerminal(command)
}

/** With an extension that debugs the open file, or a launch.json, it's the extension that runs it. */
async function start(mode: 'debug' | 'run') {
  if (useExtensionsStore.getState().installed.some(e => e.code && e.contributes.debuggers)) {
    await loadMonacoPane()
    if (await (await import('@/extensions/debug')).debugOrNot(mode === 'run')) return
  }
  await runActiveFile(mode)
}

export default function MenuBar() {
  const t = useT()
  const [open, setOpen]   = useState<number | null>(null)
  const [about, setAbout] = useState(false)

  async function openFolder() {
    const path = await selectFolder().catch(() => null)
    if (!path) return
    useSettingsStore.getState().setWorkspacePath(path)
    await saveConfig(useSettingsStore.getState().toConfig())
  }

  function closeActive() {
    const st = useEditorStore.getState()
    const path = activePath()
    if (path) st.requestClose([path], st.activePane)
  }

  function showTerminal() {
    const st = useEditorStore.getState()
    if (!st.terminalVisible) st.toggleTerminal()
  }

  function editWithAi() {
    void loadMonacoPane().then(() => import('./InlineEdit')).then(m => m.openInlineEdit(translate))
  }

  // The shortcuts shown in the menus that neither Monaco nor Editor.tsx handle themselves.
  // Capture phase, so they work wherever the focus is.
  useEffect(() => {
    let chordUntil = 0 // Ctrl+K was pressed: the next key completes the shortcut

    function shortcutFor(e: KeyboardEvent): (() => void) | undefined {
      const st = useEditorStore.getState()
      const ctrl = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      const inTerminal = !!(e.target as HTMLElement | null)?.closest?.('.xterm')

      if (key === 'f5' && !e.shiftKey && !e.altKey) return () => void start(ctrl ? 'run' : 'debug')
      if (ctrl && !e.altKey && !e.shiftKey && (key === '`' || e.code === 'Backquote')) return st.toggleTerminal
      if (ctrl && !e.altKey && key === 'pagedown') return () => st.cycleEditor(1)
      if (ctrl && !e.altKey && key === 'pageup') return () => st.cycleEditor(-1)
      if (inTerminal) return undefined // everything else belongs to the shell

      if (Date.now() < chordUntil && !['control', 'shift', 'alt', 'meta'].includes(key)) {
        chordUntil = 0
        if (key === 'o' && ctrl) return () => void openFolder()
        if (key === 's') return () => void st.saveAll()
        return undefined
      }
      if (!ctrl || e.altKey) return undefined
      if (e.shiftKey) return key === 'p' ? openPalette : undefined
      const inCode = !!(e.target as HTMLElement | null)?.closest?.('.monaco-editor') && !!activeEditor()
      if (inCode && (key === 'i' || (key === 'k' && !activeEditor()!.getSelection()?.isEmpty()))) return editWithAi
      // Not consumed: Monaco has its own Ctrl+K combinations (comment, format…).
      if (key === 'k') { chordUntil = Date.now() + 3000; return undefined }
      if (key === 'n') return () => useExplorerStore.getState().setNewItemMode('file')
      if (key === 'w') return closeActive
      if (key === ',') return () => st.setSettingsOpen(true)
      return undefined
    }

    function onKey(e: KeyboardEvent) {
      const wasChord = Date.now() < chordUntil
      const run = shortcutFor(e)
      if (!run) return
      e.preventDefault()
      // Monaco must still see the second key of a chord, or it would keep waiting for it.
      if (!wasChord) e.stopPropagation()
      if (!e.repeat) run()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const ed  = useEditorStore.getState
  const exp = useExplorerStore.getState

  const menus: Menu[] = [
    {
      label: t('menu.file'),
      items: [
        { label: t('menu.newFile'),      shortcut: 'Ctrl+N',      onClick: () => exp().setNewItemMode('file') },
        { label: t('menu.newFolder'),    onClick: () => exp().setNewItemMode('folder') },
        { label: t('menu.openFolder'),  shortcut: 'Ctrl+K Ctrl+O', onClick: openFolder },
        { separator: true },
        { label: t('menu.save'),          shortcut: 'Ctrl+S',      onClick: saveActive },
        { label: t('menu.saveAll'),      shortcut: 'Ctrl+K S',    onClick: () => void ed().saveAll() },
        { separator: true },
        { label: t('menu.closeEditor'),  shortcut: 'Ctrl+W',      onClick: closeActive },
        { label: t('menu.exit'),          onClick: () => window.codegravity?.closeWindow() }
      ]
    },
    {
      label: t('menu.edit'),
      items: [
        { label: t('menu.undo'),   shortcut: 'Ctrl+Z', onClick: () => editorTrigger('undo') },
        { label: t('menu.redo'),   shortcut: 'Ctrl+Y', onClick: () => editorTrigger('redo') },
        { separator: true },
        { label: t('menu.cut'),    shortcut: 'Ctrl+X', onClick: () => editorAction('editor.action.clipboardCutAction') },
        { label: t('menu.copy'),   shortcut: 'Ctrl+C', onClick: () => editorAction('editor.action.clipboardCopyAction') },
        { label: t('menu.paste'),  shortcut: 'Ctrl+V', onClick: () => editorAction('editor.action.clipboardPasteAction') },
        { separator: true },
        { label: t('menu.find'),    shortcut: 'Ctrl+F', onClick: () => editorAction('actions.find') },
        { label: t('menu.replace'), shortcut: 'Ctrl+H', onClick: () => editorAction('editor.action.startFindReplaceAction') },
        { separator: true },
        { label: t('inline.title'), shortcut: 'Ctrl+I', onClick: editWithAi }
      ]
    },
    {
      label: t('menu.selection'),
      items: [
        { label: t('menu.selectAll'),      shortcut: 'Ctrl+A', onClick: () => editorTrigger('selectAll') },
        { separator: true },
        { label: t('menu.copyLineUp'),    onClick: () => editorAction('editor.action.copyLinesUpAction') },
        { label: t('menu.copyLineDown'),  onClick: () => editorAction('editor.action.copyLinesDownAction') },
        { label: t('menu.moveLineUp'),    shortcut: 'Alt+↑', onClick: () => editorAction('editor.action.moveLinesUpAction') },
        { label: t('menu.moveLineDown'),  shortcut: 'Alt+↓', onClick: () => editorAction('editor.action.moveLinesDownAction') },
        { separator: true },
        { label: t('menu.expandSelection'), onClick: () => editorAction('editor.action.smartSelect.expand') },
        { label: t('menu.shrinkSelection'), onClick: () => editorAction('editor.action.smartSelect.shrink') }
      ]
    },
    {
      label: t('menu.view'),
      items: [
        { label: t('menu.commandPalette'), shortcut: 'Ctrl+Shift+P', onClick: openPalette },
        { separator: true },
        { label: t('activity.explorer'),       onClick: () => ed().setLeftPanel('explorer') },
        { label: t('activity.search'),         onClick: () => ed().setLeftPanel('search') },
        { label: t('activity.sourceControl'), onClick: () => ed().setLeftPanel('git') },
        { label: t('activity.extensions'),     onClick: () => ed().setLeftPanel('extensions') },
        { separator: true },
        { label: t('menu.toggleTerminal'),    shortcut: 'Ctrl+`', onClick: () => ed().toggleTerminal() },
        { label: t('menu.toggleAgentPanel'), onClick: () => ed().toggleAgentPanel() },
        { separator: true },
        { label: t('editor.splitRight'), shortcut: 'Ctrl+L',     onClick: () => ed().splitEditorRight() },
        { label: t('editor.splitDown'),  shortcut: 'Ctrl+Alt+L', onClick: () => ed().splitEditorDown() },
        { separator: true },
        { label: t('settings.title'), shortcut: 'Ctrl+,', onClick: () => ed().setSettingsOpen(true) }
      ]
    },
    {
      label: t('menu.go'),
      items: [
        { label: t('menu.nextEditor'),     shortcut: 'Ctrl+PageDown', onClick: () => ed().cycleEditor(1) },
        { label: t('menu.previousEditor'), shortcut: 'Ctrl+PageUp',   onClick: () => ed().cycleEditor(-1) },
        { separator: true },
        { label: t('menu.goToLine'), shortcut: 'Ctrl+G', onClick: () => editorAction('editor.action.gotoLine') },
        { label: t('menu.goToSymbol'),      shortcut: 'Ctrl+Shift+O', onClick: () => editorAction('editor.action.quickOutline') }
      ]
    },
    {
      label: t('menu.run'),
      items: [
        { label: t('menu.newTerminal'),    onClick: showTerminal },
        { label: t('menu.toggleTerminal'), shortcut: 'Ctrl+`', onClick: () => ed().toggleTerminal() },
        { separator: true },
        { label: t('menu.startDebugging'),        shortcut: 'F5', onClick: () => void start('debug') },
        { label: t('menu.runWithoutDebugging'),  shortcut: 'Ctrl+F5', onClick: () => void start('run') },
        ...(useExtensionsStore.getState().installed.some(e => e.code) ? [{ label: t('tasks.run'), onClick: () => useEditorStore.setState({ tasksOpen: true }) }] : [])
      ]
    },
    {
      label: t('menu.help'),
      items: [
        { label: t('menu.documentation'),       onClick: () => ed().setDocsOpen(true) },
        { label: t('menu.keyboardShortcuts'),  onClick: () => ed().setShortcutsOpen(true) },
        { separator: true },
        { label: t('menu.checkUpdates'), onClick: () => void useUpdateStore.getState().checkNow() },
        { label: t('menu.about'),   onClick: () => setAbout(true) }
      ]
    }
  ]

  function runItem(item: MenuItem) {
    setOpen(null)
    if ('separator' in item) return
    if (item.disabled) return
    item.onClick?.()
  }

  return (
    <>
      <div className="no-drag flex items-stretch h-full text-xs text-fg-secondary">
        {menus.map((menu, i) => (
          <div key={menu.label} className="relative flex items-stretch">
            <button
              onClick={() => setOpen(open === i ? null : i)}
              onMouseEnter={() => { if (open !== null) setOpen(i) }}
              className={`px-2 flex items-center transition-colors ${
                open === i ? 'bg-bg-tertiary text-fg-primary' : 'hover:text-fg-primary'
              }`}
            >
              {menu.label}
            </button>

            {open === i && (
              <div className="absolute left-0 top-full mt-px z-[10000] min-w-[220px] bg-bg-secondary border border-border-color rounded-b shadow-2xl py-1">
                {menu.items.map((item, j) =>
                  'separator' in item ? (
                    <div key={j} className="my-1 border-t border-border-color" />
                  ) : (
                    <button
                      key={j}
                      onClick={() => runItem(item)}
                      disabled={item.disabled}
                      className={`w-full flex items-center justify-between gap-6 px-3 py-1 text-left transition-colors ${
                        item.disabled
                          ? 'text-fg-faint cursor-default'
                          : 'text-fg-primary hover:bg-bg-selection'
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.shortcut && <span className="text-[10px] text-fg-muted">{shownKeys(item.shortcut)}</span>}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Click-away overlay while a menu is open */}
      {open !== null && (
        <div className="fixed inset-0 z-[9999]" onClick={() => setOpen(null)} />
      )}

      {about && (
        <Dialog
          title="CodeGravity"
          message={`${t('menu.aboutMessage').replace('{version}', __APP_VERSION__)} ${t('menu.aboutBuiltWith')}`}
          onClose={() => setAbout(false)}
          buttons={[
            { label: 'GitHub', onClick: () => window.open(REPOSITORY_URL) },
            { label: t('dialog.ok'), variant: 'primary', onClick: () => setAbout(false) }
          ]}
        />
      )}
    </>
  )
}
