# Changelog

## 0.10.0 — 2026-12-26

### Added
- Previews of `.doc`, `.ppt`, `.odt` and `.odp` files, and of `.emf` and `.wmf` drawings.
- **Present** plays a PowerPoint file on the whole screen, with its transitions and animations.
- Excel previews show conditional formatting, and `.xls` and `.ods` files their colours, fonts and charts.
- Word previews show charts, and the old Windows drawings (EMF, WMF).
- PowerPoint previews show the pictures inside SmartArt and the old Windows drawings.

### Changed
- The installer takes 17.8 MB instead of 8.3: the rest is what reads and draws these files.

## 0.9.0 — 2026-12-26

### Added
- PowerPoint previews show the slides as designed: backgrounds, pictures, shapes, tables and charts. They used to show
  only the text.
- Excel previews show fonts, colours, borders, merged cells, column and row sizes, table styles, pictures, shapes and
  charts.
- Word previews show pages, with their margins, fonts, headers, footers and tables.
- `.pptm`, `.ppsx`, `.potx`, `.docm`, `.dotx`, `.xlsm` and `.xltx` files open in the preview too.

## 0.8.0 — 2026-12-26

### Added
- Versions for macOS (Apple and Intel processors) and Linux (`.deb`, `.rpm` and AppImage), which also update
  themselves. API keys are kept with the Keychain or the desktop's keyring.

### Changed
- The window has the usual Windows buttons, minimize, maximize and close, instead of coloured dots. On a Mac it has the
  system's own.

### Fixed
- The builds made for development opened a console window behind the app.
- A setting could be lost if an antivirus or a backup was reading the settings file just then.

## 0.7.0 — 2026-12-25

### Added
- The agent edits only the parts of a file that change, instead of writing it whole again.
- It uses each provider's own tool calling. Models that don't have it keep working through text, and which ones is
  remembered.
- It finds code by what it does, not only by exact text, with an index kept in this computer's memory.
- `Ctrl+K` with code selected, or `Ctrl+I`: say what to change and see it in place, to accept or reject.
- MCP servers, by program or by address: their tools, for the agent. It asks before using each one.
- Images in the chat: paste, drag or attach them.
- What was spent by each task, this session and this month, and a monthly limit in dollars.
- The answer appears as it is written, and the panel says what the agent is doing, for how long, and what a command
  prints while it runs. Each change shows its lines.

### Changed
- What a request shares with the previous one is sent the same way, so providers that keep it charge less for it.
- Answers may take as long as they need while they keep arriving; before, 60 seconds was the most.

### Fixed
- The open file was sent to the model even if it held passwords or keys, such as `.env`.
- A file read while a change was still being "typed" in its tab could reach the model incomplete.

## 0.6.0 — 2026-12-25

### Added
- Extensions of every kind: languages with their colours, suggestions, help, formatting and errors; debuggers, with
  breakpoints, variables, call stack and console; tests, tasks, other source controls, editors for a kind of file,
  decorations over the code, key maps such as Vim's, live output, icon fonts and menus inside menus.
- Extensions that need others, or packs of them, are installed together.
- `.tmTheme` themes.

### Changed
- Extensions that depend on each other share a process, so one can use what another offers.
- An extension whose `definition` provider covers a language replaces the built-in language server for it.

### Fixed
- Installing an extension seemed to be cancelled on switching to another panel: it now goes on, the status bar shows how
  far it is, and the question before installing appears in whatever panel is open.
- File addresses given to extensions had one slash too many, which broke some language servers.
- An extension's page no longer takes the keyboard from you when it finishes loading while you write.
- Settings whose default is "nothing" reached extensions as empty lists or texts.

## 0.5.0 — 2026-12-25

### Added
- Extensions that run code, such as Claude Code, Codex and Pixel Agents: panels at each side and next to the terminal,
  tabs, commands, shortcuts, terminals, settings and messages. CodeGravity asks before installing one. They need
  Node.js, which the app can download. Most of the ones that add a language or a debugger don't work yet.
- Icon themes for files and folders.
- The command palette (`Ctrl+Shift+P`) also has the commands of the extensions.

### Fixed
- The Themes list offered extensions that then failed with "This extension has no themes or snippets to use here".
  Most were icon themes, which now work; the ones that bring nothing usable are no longer listed.
- Two settings changed at almost the same moment could leave the older value saved.

## 0.4.0 — 2026-12-25

### Added
- Language support for Python, Rust, Go, C, C++, C#, PHP, Ruby, Lua, Bash, YAML and Dockerfile through their language
  servers: errors as you type, suggestions, help on hover, go to definition, references, rename and formatting. The
  status bar offers the command that installs a missing one.
- Extensions: themes and snippets made for VS Code, from Open VSX or a `.vsix` file. A theme colours the whole window.

## 0.3.0 — 2026-12-25

### Added
- The agent works by itself on a whole task: it lists, reads and searches files, changes them, runs commands, reads
  the errors and fixes them. The shield button chooses what it asks about first; it always asks before reading files
  that hold passwords or keys.
- Source control: see what changed in a file side by side, browse the history of commits, and have the AI write the
  commit message.

## 0.2.3 — 2026-12-25

### Fixed
- Looking for updates always failed in 0.2.2. That version has to be replaced by hand, this one updates itself.

## 0.2.2 — 2026-12-25

### Added
- CodeGravity looks for new versions by itself and installs them with one click. Updates are signed: any that
  doesn't come from the author is rejected. It can be turned off in Settings.

### Security
- Replaced or updated every library with known vulnerabilities (`xlsx`, `dompurify`, `react-router`, `vite`).

## 0.2.1 — 2026-12-25

### Changed
- CodeGravity is now licensed under the GNU AGPL v3, with author attribution (see `NOTICE`).

## 0.2.0 — 2026-12-24

### Changed
- The whole backend is now written in Rust, with Tauri instead of Electron.
- The code editor loads right after the window appears instead of before it.
- Search uses every processor core.
- Minimising the window returns unused memory to the system.
- The documentation, the shortcut list and About are up to date in all 14 languages. About now links here.

### Kept
- Settings and API keys from version 0.1 carry over by themselves. The previous file is kept, still
  encrypted, as `config.v0.1.json`.

### Security
- Web pages shown inside previews have no access to the app's commands.

## 0.1.0

First version, built on Electron.
