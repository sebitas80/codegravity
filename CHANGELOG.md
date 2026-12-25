# Changelog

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
