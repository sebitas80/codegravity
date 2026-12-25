import type { Locale } from '../types'

/** Source of truth for UI string keys: every other locale must define exactly these. */
export const enUi = {
  'activity.explorer': 'Explorer',
  'activity.search': 'Search',
  'activity.sourceControl': 'Source Control',
  'activity.extensions': 'Extensions',
  'activity.terminal': 'Terminal',
  'activity.agentPanel': 'Agent Panel',
  'activity.agentRecord': 'Agent Record',
  'activity.settings': 'Settings',

  'explorer.title': 'Explorer',
  'explorer.moreActions': 'More Actions...',
  'explorer.openFolder': 'Open Folder...',
  'explorer.noWorkspace': 'No workspace selected',
  'explorer.rename': 'Rename...',
  'explorer.duplicate': 'Duplicate',
  'explorer.hide': 'Hide',
  'explorer.unhide': 'Unhide',
  'explorer.delete': 'Delete',
  'explorer.deleteConfirmMessage': 'This action cannot be undone.',

  'fileTree.retry': 'Retry',

  'search.placeholder': 'Search in files…',
  'search.result': 'result',
  'search.results': 'results',
  'search.in': 'in',
  'search.file': 'file',
  'search.files': 'files',
  'search.noResultsFor': 'No results for',
  'search.typeToSearch': 'Type to search workspace files',

  'git.sourceControl': 'Source Control',
  'git.refresh': 'Refresh',
  'git.notARepo': 'Not a git repository',
  'git.noChanges': 'No changes',
  'git.staged': 'Staged',
  'git.changes': 'Changes',
  'git.commit': 'Commit',
  'git.commitPlaceholder': 'Message (commit)',
  'git.push': 'Push',
  'git.pull': 'Pull',
  'git.stage': 'Stage',
  'git.unstage': 'Unstage',
  'git.stageAll': 'Stage All',
  'git.unstageAll': 'Unstage All',
  'git.discard': 'Discard Changes',
  'git.discardConfirm': 'Discard changes? This cannot be undone.',
  'dialog.save': 'Save',
  'dialog.dontSave': "Don't Save",
  'dialog.cancel': 'Cancel',
  'dialog.saveBeforeClosing': 'Do you want to save the changes before closing?',

  'extensions.placeholder': 'Search extensions…',
  'extensions.empty': 'No extensions yet',

  'status.noWorkspace': 'No workspace',
  'statusbar.goLive': 'Go Live',
  'statusbar.stopLiveServer': 'Stop Live Server',
  'statusbar.port': 'Port:',
  'statusbar.openWithLiveServer': 'Open with Live Server',

  'agent.title': 'Agent',
  'agent.panelTitle': 'Agent Panel',
  'agent.send': 'Send',
  'agent.missingApiPrefix': 'Connect an API key in',
  'agent.settingsLink': 'Settings',
  'editor.cannotOpen': "This file can't be opened",
  'editor.previewFailed': 'Could not preview this file',
  'editor.pptxTextOnly': 'Text-only preview (slide layout and images are not rendered).',
  'editor.slide': 'Slide',

  'proposed.title': 'Proposed changes',
  'proposed.files': 'files',
  'proposed.accept': 'Accept changes',
  'proposed.reject': 'Reject',

  'record.empty': 'No changes yet this session.',
  'record.keep': 'Keep',
  'record.undo': 'Undo',
  'record.kept': 'Kept',
  'record.undone': 'Undone',
  'record.pending': 'Pending decision',
  'record.livePreview': 'Live preview',
  'record.before': 'Before',
  'record.after': 'After',
  'record.pageAddressPlaceholder': 'e.g. about.html',

  'agent.mustInit': 'Run /init first so the agent can learn about this project.',
  'agent.noWorkspace': 'Open a folder first.',
  'agent.noWorkingModels': 'No verified working models yet — test some in Settings, then pick one from Working Models.',
  'agent.initScanning': 'Scanning the project…',
  'agent.initDone': 'PROJECT.md generated. The agent is ready to use.',
  'agent.refreshScanning': 'Rescanning the project…',
  'agent.refreshDone': 'PROJECT.md updated.',
  'agent.scanFailed': 'Could not scan the project:',
  'agent.noActiveFile': 'Open a file first to use this command.',
  'agent.fixThinking': 'Looking for errors in',
  'agent.optimizeThinking': 'Looking for performance improvements in',
  'agent.renameUsage': 'Usage: /rename <variable> por <new name>',
  'agent.renameSearching': 'Searching for references to',
  'agent.renameNoMatches': 'No references found for',
  'agent.renameFoundIn': 'Found references in',
  'agent.noChangesProposed': "The agent didn't propose any file changes.",
  'agent.changesApplied': 'Changes applied.',
  'agent.changesRejected': 'Changes rejected.',
  'agent.changesUndone': 'Changes undone.',
  'agent.thinking': 'Thinking…',
  'agent.stop': 'Stop',
  'agent.interrupted': 'Stopped.',
  'agent.cmdInit': 'Scan the project and generate PROJECT.md',
  'agent.cmdRefresh': 'Rescan the project and update PROJECT.md',
  'agent.cmdFix': 'Find and fix bugs in the active file',
  'agent.cmdOptimize': 'Look for performance improvements in the active file',
  'agent.cmdRename': 'Rename a variable across the project',
  'agent.cmdClear': 'Clear the conversation',
  'agent.unknownCommand': 'Unknown command:',
  'agent.clearPlaceholder': 'Type a message… try /init, /fix, /optimize, /rename',

  'editor.noFilesOpen': 'No files open',
  'editor.openFromExplorer': 'Open a file from the Explorer to start editing',
  'editor.splitRight': 'Split Editor Right',
  'editor.splitDown': 'Split Editor Down',
  'editor.closeSplitEditor': 'Close Split Editor',
  'editor.closeAll': 'Close All',
  'editor.closeSaved': 'Close Saved',

  'terminal.title': 'Terminal',
  'terminal.clear': 'Clear Terminal',
  'terminal.moveToBottom': 'Move to Bottom',
  'terminal.moveToLeft': 'Move to Left',
  'terminal.moveToRight': 'Move to Right',
  'terminal.processExited': 'process exited with code',

  'settings.title': 'Settings',
  'settings.colorTheme': 'Color Theme',
  'settings.dark': 'Dark',
  'settings.light': 'Light',
  'settings.language': 'Language',
  'settings.agentNickname': 'What should the agent call you?',
  'settings.agentNicknamePlaceholder': 'Enter your name or nickname',
  'settings.agentProvider': 'Agent Provider',
  'settings.model': 'Model',
  'settings.apiKey': 'API Key',
  'settings.modelsFolder': 'Ollama Models Folder',
  'settings.ollamaFolderHint': 'Select your Ollama models folder to list the available models',
  'settings.showApiKey': 'Show/hide API key',
  'settings.clearApiKey': 'Clear API key',
  'settings.apiPlan': 'API Plan',
  'settings.planFree': 'Free',
  'settings.planPaid': 'Paid',
  'settings.apiPlanHint': 'Free shows only models that work on a free-tier key; Paid unlocks the full catalog.',
  'settings.noFreeModels': 'No free-tier models found for this key — try Paid.',
  'settings.clearAllModelStatus': 'Clear all model status dots',
  'settings.testAllModels': 'Test all models',
  'settings.testingModels': 'Testing',
  'settings.testModelPrompt': 'This is just a test. If it works, reply with only a "." to save tokens.',
  'settings.workingModelsLabel': 'Working Models',
  'settings.workingModelsHint': 'No API key here — this lists every provider+model pair that last answered successfully, so you can pick a known-working one straight away.',
  'settings.arenaHint': 'No API key here either — this fires your request at up to 4 verified working models at once (each with a short time budget), then has one of them judge the field and keeps the best answer.',
  'settings.arenaModelInfo': 'Competes automatically using up to 4 of your verified working models (capped to keep it fast and cheap):',
  'settings.arenaBadge': 'Arena',
  'settings.noWorkingModelsYet': 'No verified working models yet. Test some models under a real provider first.',
  'settings.comingSoon': 'More settings coming soon',
  'settings.logout': 'Log Out',
  'settings.logoutConfirmTitle': 'Log out?',
  'settings.logoutConfirmMessage': 'This clears your saved workspace, API keys, and provider settings on this device. You can set them up again right after.',
  'settings.exportApiKeys': 'Export API keys',
  'settings.importApiKeys': 'Import API keys',
  'settings.exportSuccess': 'API keys exported',
  'settings.exportError': "Couldn't export API keys",
  'settings.importSuccess': 'API keys imported',
  'settings.importError': "Couldn't import — not a valid API keys file",

  'welcome.username': 'Username',
  'welcome.usernamePlaceholder': 'Enter your username',
  'welcome.usernameRequired': 'Username is required',
  'welcome.workspaceFolder': 'Workspace Folder',
  'welcome.noFolderSelected': 'No folder selected',
  'welcome.browse': 'Browse...',
  'welcome.workspaceRequired': 'Workspace folder is required',
  'welcome.llmProvider': 'LLM Provider',
  'welcome.reset': 'Reset',
  'welcome.continue': 'Continue →',
  'welcome.saving': 'Saving...',
  'welcome.savingConfig': 'Saving configuration...',
  'welcome.savedOpening': 'Configuration saved! Opening editor...',
  'welcome.folderPickerError': 'Could not open folder picker.',
  'welcome.saveFailed': 'Failed to save config.',

  'menu.file': 'File',
  'menu.edit': 'Edit',
  'menu.selection': 'Selection',
  'menu.view': 'View',
  'menu.go': 'Go',
  'menu.run': 'Run',
  'menu.help': 'Help',
  'menu.newFile': 'New File',
  'menu.newFolder': 'New Folder',
  'menu.openFolder': 'Open Folder…',
  'menu.save': 'Save',
  'menu.saveAll': 'Save All',
  'menu.closeEditor': 'Close Editor',
  'menu.exit': 'Exit',
  'menu.undo': 'Undo',
  'menu.redo': 'Redo',
  'menu.cut': 'Cut',
  'menu.copy': 'Copy',
  'menu.paste': 'Paste',
  'menu.find': 'Find',
  'menu.replace': 'Replace',
  'menu.selectAll': 'Select All',
  'menu.copyLineUp': 'Copy Line Up',
  'menu.copyLineDown': 'Copy Line Down',
  'menu.moveLineUp': 'Move Line Up',
  'menu.moveLineDown': 'Move Line Down',
  'menu.expandSelection': 'Expand Selection',
  'menu.shrinkSelection': 'Shrink Selection',
  'menu.commandPalette': 'Command Palette…',
  'menu.toggleTerminal': 'Toggle Terminal',
  'menu.toggleAgentPanel': 'Toggle Agent Panel',
  'menu.nextEditor': 'Next Editor',
  'menu.previousEditor': 'Previous Editor',
  'menu.goToLine': 'Go to Line/Column…',
  'menu.goToSymbol': 'Go to Symbol…',
  'menu.newTerminal': 'New Terminal',
  'menu.startDebugging': 'Start Debugging',
  'menu.runWithoutDebugging': 'Run Without Debugging',
  'menu.documentation': 'Documentation',
  'menu.keyboardShortcuts': 'Keyboard Shortcuts',
  'menu.about': 'About CodeGravity',
  'menu.aboutMessage': 'A fast, open-source code editor & IDE. Version {version} — GNU AGPL v3 License.',
  'menu.aboutBuiltWith': 'Built with Rust, Tauri, React and Monaco.',
  'dialog.ok': 'OK',
  'explorer.newFile': 'New File...',
  'explorer.newFolder': 'New Folder...',
  'explorer.refresh': 'Refresh Explorer',
  'explorer.collapseAll': 'Collapse Folders in Explorer',
  'editor.close': 'Close',
  'statusbar.switchBranch': 'Switch Branch...',
  'git.error': 'Git error',
  'git.commitFailed': 'Commit failed',
  'liveServer.previewFailed': 'Could not start preview server',
  'explorer.cannotReadDir': 'Cannot read directory',
  'agent.requestFailed': 'Request failed',
  'agent.noArenaModels': 'No verified working models to compete',
  'agent.arenaAllFailed': 'Every competing model failed to answer this time',
  'agent.noWorkingModelSelected': 'No verified working model selected',
  'agent.writeProjectFailed': 'Could not write PROJECT.md:',
  'agent.networkBlocked': 'Your network is blocking this provider: its address resolves to a local IP, which usually means your internet provider filters it. Switch your DNS (e.g. 1.1.1.1 or 8.8.8.8) or use a VPN. Blocked host:',
  'agent.networkUnreachable': 'Could not reach the provider — check your internet connection. Host:',
  'agent.ollamaNotRunning': 'Ollama isn\'t running — start it (open the Ollama app or run "ollama serve") and try again.',
  'agent.refused': 'The model declined to answer this request.',
  'agent.timeout': 'The model took too long to answer.',
  'agent.truncated': 'The answer was cut off because it reached the model\'s output limit. Incomplete files were discarded — ask for a smaller change.',
  'agent.outsideWorkspace': 'Ignored, outside the open folder:',
  'agent.writeFailed': 'Could not write:',
  'explorer.opFailed': 'The operation could not be completed',
  'settings.languageRestartHint': 'The code editor\'s own menus (find, right-click, command palette) switch language after restarting the app. They aren\'t translated into Hindi, Arabic or Indonesian.'
}

const en: Locale = {
  label: 'English',
  ui: enUi,
  docs: {
    title: 'Documentation',
    intro: 'Welcome to CodeGravity — a fast, open-source code editor with a multi-provider AI agent built in. Here is a tour of everything it can do.',
    sections: [
      { heading: 'Getting Started', body: [
        'The first time you open CodeGravity, a welcome screen asks for a username, a workspace folder and an AI provider. You can change all of them later in Settings.',
        'The interface is available in 14 languages: English, Español, Français, Deutsch, Português, 简体中文, हिन्दी, العربية, Русский, 日本語, 한국어, Italiano, Türkçe, Bahasa Indonesia. Switch any time in Settings → Language.',
        'On first launch the interface follows your system\'s language (English if it isn\'t one of these).'
      ]},
      { heading: 'Explorer', body: [
        'Open a folder from File → Open Folder…, or the "…" button in the Explorer.',
        'Hover the workspace name to create a New File / New Folder, refresh, or collapse all folders.',
        'Drag a file or folder onto another folder to move it in; drop it on the empty area below the tree to move it back to the workspace root.',
        'Ctrl+Z undoes the last drag-and-drop move (only while the Explorer has focus, not the editor).',
        'Each file shows a type-specific icon — including archives (.zip/.rar/.7z), PDFs, and Office documents.',
        'Right-click a file or folder for Rename, Duplicate, Hide and Delete. A hidden item stays visible but dimmed (grayed icon and name) instead of disappearing — hiding a folder dims everything inside it too. Unhide it the same way to bring it back to full color.'
      ]},
      { heading: 'Editor', body: [
        'Powered by Monaco (the engine behind VS Code) with syntax highlighting for every supported language.',
        'Press Ctrl+S to save. When you close a tab with unsaved changes you will be asked to save.',
        'Images, video and audio open as a native preview.',
        'PDF, Word (.docx), Excel (.xlsx/.xls/.ods) and PowerPoint (.pptx) open as a read-only preview — PDFs render page by page, Word converts to formatted text, Excel shows a spreadsheet with sheet tabs, and PowerPoint shows the text content of each slide (not the visual slide layout). Legacy binary formats (.doc, .ppt, .odt, .odp) and other unrecognized binaries show a "can\'t open" placeholder instead.',
        'Split the editor right (Ctrl+L) or down (Ctrl+Alt+L) — or use the split icon / "…" menu in the tab bar. Each half keeps its own tabs; the "…" menu also has Close All and Close Saved for whichever pane you\'re in.',
        'Closing the window with unsaved files asks you first, too.'
      ]},
      { heading: 'Search', body: [
        'Use the Search panel to find text across your workspace.',
        'Click a result to jump to that file — the match is selected and highlighted.'
      ]},
      { heading: 'Source Control', body: [
        'The Source Control panel shows changed files and the current branch.',
        'Stage, unstage, discard, commit, push and pull directly from the panel.',
        'Click the branch name in the status bar to switch to another local branch.'
      ]},
      { heading: 'Terminal', body: [
        'The integrated terminal is a real shell — run any command, including interactive tools.',
        'Right-click it to move it to the bottom, left or right. The button in its header restarts the session with a clean screen.',
        'With text selected, Ctrl+C copies it; with nothing selected it interrupts the running program. Ctrl+V pastes.'
      ]},
      { heading: 'Run & Live Server', body: [
        'Ctrl+F5 (Run Without Debugging) runs the active file in the terminal — supports Python, Node (JS/TS), Go, PHP, Ruby, Java and shell/batch scripts out of the box.',
        'F5 (Start Debugging) does the same, except for Python it opens an interactive pdb session in the terminal instead — this is a real interactive debugger (breakpoints, step, inspect variables), not a full graphical one with breakpoints in the gutter.',
        'For an HTML file, both F5 and Ctrl+F5 open it with Live Server instead of the terminal.',
        '"Go Live" in the bottom status bar starts a local static server for the whole workspace, opens it in your browser, and reloads the page automatically whenever you save a file. Click it again (it now shows the port) to stop the server.',
        'Right-click any .html/.htm file in the Explorer for "Open with Live Server" to launch that specific page.',
        'The server only listens on localhost — it is not reachable from other devices on your network.'
      ]},
      { heading: 'AI Agent — Providers', body: [
        'CodeGravity talks to 14 real AI providers — Claude, OpenAI, Google Gemini, DeepSeek, Qwen, Kimi, NVIDIA NIM, Groq, OpenRouter, Mistral AI, Cohere, xAI (Grok), Hugging Face and Perplexity — plus Ollama for local models.',
        'Each provider keeps its own separate API key in Settings, so switching providers never overwrites another one\'s key.',
        'Ollama has no API key: point it at your local Ollama models folder instead, and its installed models are listed automatically.',
        'Gemini, Groq, NVIDIA NIM and OpenRouter have a Free / Paid toggle in Settings — Free filters the model list down to the ones that realistically work on a free-tier key for that provider (this is a best-effort heuristic for Groq/NVIDIA, since their APIs don\'t report a tier; it\'s exact for OpenRouter, which reports real pricing).',
        'Model lists update by themselves: a new model shows up as soon as its provider releases it, newest first. With a saved key the list comes from the provider\'s own API; without one, from the public models.dev catalog (no key or personal data is sent). If you never picked a model by hand, the newest one of the same family is selected for you.',
        'Models that can\'t answer a chat request are hidden automatically: embeddings, image, audio and moderation models, plus OpenAI\'s "-pro" models, which only work through a different OpenAI API.',
        'If a provider can\'t be reached, the error tells you whether you\'re offline or your network is blocking it. Some internet providers redirect AI domains to a local address (for example OpenRouter on some Telefónica/Movistar lines); switching your DNS to 1.1.1.1 or 8.8.8.8, or using a VPN, fixes it.'
      ]},
      { heading: 'AI Agent — Model Health', body: [
        'Every model shows a small dot: gray means never tried, blue (pulsing) means a call to it is in flight right now, green means it last answered successfully, red means the provider rejected the call outright (bad key, no credits, unknown model).',
        'A call that merely times out (the model was just slow) does NOT turn the dot red — only an explicit rejection from the provider does.',
        'Settings has a "Test all models" button that pings every currently listed model for that provider with a one-word throwaway prompt (to save tokens) and updates all their dots, plus a "Clear all model status dots" button that resets every provider at once.'
      ]},
      { heading: 'AI Agent — Working Models & CodeGravity-Code', body: [
        '"Working Models" is a special entry in the provider list — not a real API. It aggregates every provider+model pair that is currently green, across all your configured providers, so you can jump straight to something you already know works.',
        '"CodeGravity-Code" is also not a single model — it sends your request to up to 4 of your currently-green models at once, and (when more than one answers) has one of them judge the field and keep the best answer. Each model gets a 20-second time budget so one slow model can\'t stall the whole round.',
        'This "arena" mode costs more tokens than picking a single model (up to 4x, plus a judging call), since several models answer the same request — use it when you want the best possible answer and don\'t mind the extra cost.'
      ]},
      { heading: 'AI Agent — Chatting', body: [
        'Type "/" in the message box to see every available command with a description — Tab autocompletes the top match.',
        'Commands: /init (scan the project and write PROJECT.md), /refresh (rescan and update it), /fix and /optimize (work on the currently active file), /rename <old> por <new> (deterministic, project-wide rename), /clear (wipe the conversation).',
        'While the agent is thinking, the send button turns into a stop button — click it to cancel the request immediately (this does not count against the model\'s health dot).',
        'When the agent proposes file changes, review the diff dialog and Accept or Reject. On Accept, files already open in a tab update live with a typewriter-style reveal, and the Explorer refreshes automatically to show any newly created file.',
        'Press ↑ with the input empty (or the cursor at the very start) to recall your previously sent messages one at a time, ↓ to move forward again — a small "history x/y" counter appears next to the input while you\'re browsing it.'
      ]},
      { heading: 'AI Agent — Agent Record', body: [
        'The Agent Record panel (the clock icon between Search and Source Control) keeps a running log of every change-set the agent has applied during this session — it resets when you restart the app, it is not saved to disk.',
        'Each entry shows the files touched, lines added/removed, and a full diff. You get exactly one decision per entry: Keep (leave the new content on disk) or Undo (revert every file in that entry back to what it was before) — once you decide, that choice is final for that entry.',
        'If a change touched an .html file, a "Live preview" button opens a full before/after comparison side by side, each half backed by a real local server — click links inside either pane to browse to other pages of the project and see how the whole site changed, not just the one file.'
      ]},
      { heading: 'Settings', body: [
        'Switch between dark and light themes and change the interface language.',
        'The code editor\'s own menus (find, right-click, command palette) switch language after restarting the app; they aren\'t translated into Hindi, Arabic or Indonesian.',
        'Tell the agent what to call you — it will use that name whenever it addresses you.',
        'Pick your AI provider, its model, and paste its API key (or Ollama\'s models folder). The eye icon reveals the key, the broom icon clears it.',
        'For tiered providers, choose Free or Paid to control which models are listed.',
        'Your API keys are stored encrypted on this computer, readable only by your user account. You can export them to a JSON file and import them on another computer — that file is not encrypted, so keep it private.',
        'Log Out clears the saved workspace, API keys and provider settings on this device and takes you back to the welcome screen.'
      ]},
      { heading: 'Speed & Memory', body: [
        'The core of CodeGravity is written in Rust and the interface is drawn by the web view that already comes with your system, so the app doesn\'t carry a whole browser inside: the installer is small, it opens quickly and it uses less memory.',
        'The heavy parts (the code editor, the PDF and Office previews) are loaded separately so they don\'t delay the start, and search uses every processor core.',
        'Minimizing the window gives the memory it isn\'t using back to the system.',
        'Your settings live in the ".codegravity" folder of your user. Those from version 0.1 carry over by themselves, API keys included.'
      ]},
      { heading: 'Keyboard Shortcuts', body: [
        'Help → Keyboard Shortcuts lists every shortcut in the app, grouped by area (File, Edit, Selection, View, Navigation, Run, Explorer, Agent).'
      ]}
    ]
  },
  shortcuts: {
    title: 'Keyboard Shortcuts',
    sections: [
      { heading: 'File', items: [
        { keys: 'Ctrl+N', description: 'New File' },
        { keys: 'Ctrl+K Ctrl+O', description: 'Open Folder…' },
        { keys: 'Ctrl+S', description: 'Save' },
        { keys: 'Ctrl+K S', description: 'Save All' },
        { keys: 'Ctrl+W', description: 'Close Editor' }
      ]},
      { heading: 'Edit', items: [
        { keys: 'Ctrl+Z', description: 'Undo' },
        { keys: 'Ctrl+Y', description: 'Redo' },
        { keys: 'Ctrl+X', description: 'Cut' },
        { keys: 'Ctrl+C', description: 'Copy' },
        { keys: 'Ctrl+V', description: 'Paste' },
        { keys: 'Ctrl+F', description: 'Find' },
        { keys: 'Ctrl+H', description: 'Replace' }
      ]},
      { heading: 'Selection', items: [
        { keys: 'Ctrl+A', description: 'Select All' },
        { keys: 'Alt+↑', description: 'Move Line Up' },
        { keys: 'Alt+↓', description: 'Move Line Down' }
      ]},
      { heading: 'View', items: [
        { keys: 'Ctrl+Shift+P', description: 'Command Palette…' },
        { keys: 'Ctrl+`', description: 'Toggle Terminal' },
        { keys: 'Ctrl+L', description: 'Split Editor Right' },
        { keys: 'Ctrl+Alt+L', description: 'Split Editor Down' },
        { keys: 'Ctrl+,', description: 'Settings' }
      ]},
      { heading: 'Navigation', items: [
        { keys: 'Ctrl+PageDown', description: 'Next Editor' },
        { keys: 'Ctrl+PageUp', description: 'Previous Editor' },
        { keys: 'Ctrl+G', description: 'Go to Line/Column…' },
        { keys: 'Ctrl+Shift+O', description: 'Go to Symbol…' }
      ]},
      { heading: 'Run', items: [
        { keys: 'Ctrl+F5', description: 'Run Without Debugging — runs the active file in the terminal (Python, Node/JS/TS, Go, PHP, Ruby, Java, shell/batch scripts)' },
        { keys: 'F5', description: 'Start Debugging — same as above; for Python it drops into an interactive pdb session instead' }
      ]},
      { heading: 'Explorer', items: [
        { keys: 'Drag & drop', description: 'Move a file or folder into another folder, or drop it in the empty area to move it back to the workspace root' },
        { keys: 'Ctrl+Z', description: 'Undo the last drag-and-drop move (only while focus is in the Explorer, not the editor)' }
      ]},
      { heading: 'Terminal', items: [
        { keys: 'Ctrl+C', description: 'Copy the selection (with nothing selected, interrupts the running program)' },
        { keys: 'Ctrl+V', description: 'Paste' }
      ]},
      { heading: 'Source Control', items: [
        { keys: 'Ctrl+Enter', description: 'Commit (from the message box)' }
      ]},
      { heading: 'Agent', items: [
        { keys: 'Enter', description: 'Send message' },
        { keys: 'Shift+Enter', description: 'New line' },
        { keys: 'Tab', description: 'Autocomplete a "/" command' },
        { keys: '/', description: 'Show the slash-command menu (/init, /refresh, /fix, /optimize, /rename, /clear)' },
        { keys: '↑ / ↓', description: 'Recall your previous messages (with the box empty or the cursor at the start)' }
      ]}
    ]
  }
}

export default en
