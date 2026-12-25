# Changelog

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
