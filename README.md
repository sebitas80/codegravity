<div align="center">

<img src="public/icon.png" width="120" alt="CodeGravity logo">

# CodeGravity

**A fast, open-source code editor with an AI agent that works with 14 providers and your local models.**

[![Release](https://img.shields.io/github/v/release/sebitas80/codegravity?color=2b6cb0)](https://github.com/sebitas80/codegravity/releases/latest)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL%20v3-blue.svg)](LICENSE)
![Rust](https://img.shields.io/badge/backend-Rust-b7410e?logo=rust)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)
![macOS](https://img.shields.io/badge/macOS-12%2B-555555?logo=apple)
![Linux](https://img.shields.io/badge/Linux-x86__64-555555?logo=linux&logoColor=white)

[**Website**](https://sebitas80.github.io/codegravity/) · [**Download**](https://github.com/sebitas80/codegravity/releases/latest) ·
[Features](#features) · [Getting started](#getting-started) · [Shortcuts](#keyboard-shortcuts) ·
[Build it yourself](#build-it-yourself) · [Español](README.es.md)

</div>

![The editor with the explorer, the terminal and the agent](docs/images/editor.png)

## Why CodeGravity

- **Your choice of AI.** Claude, OpenAI, Gemini, DeepSeek, Qwen, Kimi, NVIDIA NIM, Groq, OpenRouter,
  Mistral, Cohere, xAI, Hugging Face, Perplexity, and local models through Ollama. You use your own keys.
- **An agent that finishes the job.** It reads the project, changes files, runs your tests and fixes what fails.
- **You decide what it asks.** Out of the box it asks before every change and every command, and any change can be
  undone later.
- **New models appear by themselves,** without updating the app.
- **Updates itself.** It tells you when there is a new version and installs it with one click.
- **Light.** The core is written in Rust and there is no browser packed inside.

### Version 0.10 (Rust) compared with 0.1 (Electron)

| | 0.1 (Electron) | 0.10 (Rust) |
|---|---|---|
| Installer | 81.4 MB | **17.8 MB** |
| Size on disk | 262 MB | **26 MB** |
| From launch to a usable editor | 0.94 s | **0.70 s** |
| Memory at rest | 305 MB | **163 MB** |

Medians of 4 and 5 launches, not counting the first, on one Windows 11 PC with a small project open. Memory is the
private memory of all the app's processes. Run `npm run measure` to try it on yours. Three things to know:

- The very first launch after installing is slower (about 5 s here), because WebView2 creates its profile.
- Until 0.9 the installer took 8.3 MB. The rest is what shows Word, Excel, PowerPoint and OpenDocument files; it loads
  only when you open one.
- On screens above 2560x1600 the graphics card draws the window, which takes roughly 150 MB more.

## Features

### An agent that shows its work

Ask for something in plain words. The agent looks through the project, proposes edits as a diff, runs
commands such as your tests, reads the errors and fixes them. You see what it is doing as it does it, and every step is
there to open and check. It finds code by what it does, and changes only the lines that need it.

![The agent working step by step and asking before it runs a command](docs/images/agent-steps.png)

The shield button chooses what it asks about first:

| Ask me before | Out of the box |
| --- | --- |
| Reading and searching files | Off. Files with passwords or keys (`.env`, private keys…) are asked about always |
| Changing files | On |
| Running commands | On |
| Using tools of MCP servers | On |

It reads and writes only inside the open folder. Commands have no such limit, so read them before allowing
them, and turn that question off only with a model you trust.

![The agent proposing a change as a diff](docs/images/agent-diff.png)

The **Agent Record** keeps every change of the session. Each one can be kept or undone, and for web
pages you can compare the whole site before and after, side by side, with working links.

![Before and after, side by side](docs/images/before-after.png)

| Command | What it does |
| --- | --- |
| `/init` | Reads the project and writes `PROJECT.md`, so the agent knows it |
| `/refresh` | Updates `PROJECT.md` |
| `/fix` | Fixes the open file |
| `/optimize` | Improves the open file |
| `/rename old por new` | Renames a whole word across the project, without using AI |
| `/clear` | Clears the conversation |

There is more:

- **Edit in place.** Select code, press `Ctrl+K` and say what to change. The new lines appear in green over the old
  ones, to accept or reject.
- **MCP servers.** Give the agent more tools, such as a browser or up-to-date documentation, from **Settings**. It asks
  before using each one.
- **Images.** Paste, drag or attach a screenshot or a design, with models that can see.
- **Spending.** Each task says what it used, and you can set a monthly limit in dollars. They are estimates from public
  prices.
- **Model health.** A dot shows whether each model answered the last time: green, red or never tried.
- **CodeGravity-Code** sends your request to up to four working models at once and keeps the best
  answer. It costs more, because every one of them is a real call.

### Always the newest models

Lists come from each provider when you have saved a key, and from the public
[models.dev](https://models.dev) catalogue when you haven't. They are sorted newest first. If you never
chose a model by hand, CodeGravity moves to the newest one of the same family.

![The model list, in the light theme](docs/images/models-light.png)

### A real editor

- [Monaco](https://microsoft.github.io/monaco-editor/), the editor inside VS Code: highlighting,
  error checking, multiple cursors and a command palette.
- Errors, suggestions, go to definition, references, rename and formatting. JavaScript, TypeScript, JSON,
  CSS and HTML have what they support built in. Python, Rust, Go, C, C++, C#, PHP, Ruby, Lua, Bash, YAML and
  Dockerfile use their own free language server: the status bar tells you if it's missing and gives you the
  command to install it.
- Split to the right or down, each half with its own tabs.
- Previews for images, video, audio, PDF, Word, Excel, PowerPoint and OpenDocument, new and old formats, with the design
  the documents have. Presentations play on the whole screen, with their animations.
- Reads Windows-1252 files correctly, so accents survive in old files.

### Extensions

The Extensions panel searches [Open VSX](https://open-vsx.org), the open registry of VS Code extensions,
and installs them. A theme colours the code, the terminal and the whole window; an icon theme changes the
explorer's icons; snippets show up as you type.

![A theme from Open VSX in use](docs/images/themes.png)

Extensions with their own code work too. Claude Code and Codex open next to the agent, and Pixel Agents shows your
agents working in an office:

![Pixel Agents running below the editor](docs/images/extensions.png)

- They can add panels, tabs, commands, shortcuts, terminals, languages, formatters, debuggers, tests, tasks, source
  controls and editors for a kind of file. If one needs others, they are installed with it.
- A download goes on while you work in another panel; the status bar shows how far it is.
- They run with your same permissions, so CodeGravity asks before installing one. Each has a switch, its settings
  and its log.
- They need Node.js 20 or newer. If you don't have it, CodeGravity offers to download it from nodejs.org.
- Tried in the app, among others: Python and its debugger, JavaScript Debugger, Java, Ruff, ESLint, Prettier, YAML,
  Svelte, Vue, Dart, Vim, GitLens, Git Graph, draw.io, REST Client, Code Runner, Error Lens and Code Spell Checker.

With an extension that debugs, `F5` stops at your breakpoints and shows the variables:

![Debugging JavaScript](docs/images/debugging.png)

### Source control

Stage, commit, push, pull, discard and switch branches without leaving the window. Click a file to see what
changed side by side, browse the history commit by commit, and let the AI write the commit message.

![The source control panel](docs/images/source-control.png)

### Terminal, run and Live Server

- A real terminal, docked at the bottom, left or right.
- **F5** and **Ctrl+F5** run the open file: Python, JavaScript, TypeScript, Go, PHP, Ruby, Java and
  shell scripts. For Python, F5 opens the `pdb` debugger, or the one of the extension you have installed.
- **Go Live** serves your folder, opens the browser, and reloads it whenever you save.

### In your language

The interface, the documentation inside the app and the shortcut list come in 14 languages: English,
Español, Français, Deutsch, Português, 简体中文, हिन्दी, العربية, Русский, 日本語, 한국어, Italiano, Türkçe and
Bahasa Indonesia.

![The documentation inside the app](docs/images/documentation.png)

## Getting started

1. Download the file for your system from the [latest release](https://github.com/sebitas80/codegravity/releases/latest):

   | System | File | How to install it |
   | --- | --- | --- |
   | Windows 10 and 11 | `CodeGravity-Setup-0.10.0.exe` | Run it. It installs for your user only, without administrator rights. |
   | macOS 12 or newer, Apple or Intel | `CodeGravity-0.10.0-mac.dmg` | Open it and drag the app to Applications. |
   | Debian, Ubuntu, Mint | `CodeGravity-0.10.0-linux.deb` | `sudo apt install ./CodeGravity-0.10.0-linux.deb` |
   | Fedora, openSUSE | `CodeGravity-0.10.0-linux.rpm` | `sudo dnf install ./CodeGravity-0.10.0-linux.rpm` |
   | Other Linux | `CodeGravity-0.10.0-linux.AppImage` | `chmod +x` it and run it. |

2. The app isn't signed with a paid certificate, so the system warns you the first time:
   - **Windows:** "Windows protected your PC". Choose **More info**, then **Run anyway**.
   - **macOS:** it says that it can't check the app. Go to **System Settings → Privacy & Security** and choose
     **Open Anyway**.
3. Pick a name, a folder and an AI provider, and paste that provider's API key. For Ollama, choose
   your models folder instead.

![The welcome screen](docs/images/welcome.png)

**Requirements:** a 64-bit system; on Linux, one from 2022 or newer (Ubuntu 22.04, Debian 12). On Windows the
interface uses Microsoft's WebView2, which Windows 11 already has; the installer adds it if it's missing. Source
control needs [Git](https://git-scm.com).

> Coming from version 0.1? Your settings and API keys carry over by themselves.

## Keyboard shortcuts

| Area | Keys | Action |
| --- | --- | --- |
| File | `Ctrl+N` | New file |
| | `Ctrl+K Ctrl+O` | Open folder |
| | `Ctrl+S` / `Ctrl+K S` | Save / save all |
| | `Ctrl+W` | Close editor |
| Edit | `Ctrl+F` / `Ctrl+H` | Find / replace |
| | `Ctrl+K` / `Ctrl+I` | Edit the selection / the line with AI |
| | `Alt+↑` / `Alt+↓` | Move the line |
| View | `Ctrl+Shift+P` | Command palette |
| | `` Ctrl+` `` | Show or hide the terminal |
| | `Ctrl+L` / `Ctrl+Alt+L` | Split right / down |
| | `Ctrl+,` | Settings |
| Go | `Ctrl+PageDown` / `Ctrl+PageUp` | Next / previous editor |
| | `Ctrl+G` / `Ctrl+Shift+O` | Go to line / symbol |
| Run | `F5` / `Ctrl+F5` | Debug / run |
| Debug | `F9` / `F10` / `F11` / `Shift+F5` | Breakpoint / step over / step into / stop |
| Terminal | `Ctrl+C` / `Ctrl+V` | Copy the selection (or interrupt) / paste |
| Source control | `Ctrl+Enter` | Commit, from the message box |
| Agent | `Enter` / `Shift+Enter` | Send / new line |
| | `↑` / `↓` | Your previous messages |

On a Mac, `⌘` does the same as `Ctrl`. **Help → Keyboard Shortcuts** has the full list.

## Your data

- **API keys** are encrypted, and only your user on your computer can read them: with Windows' own protection, the
  Keychain on macOS, or the keyring of your desktop on Linux. On a Linux without a keyring they are saved in a file
  that only your user can open, but not encrypted.
- **Your code** goes only to the AI provider you choose, and only when you use the agent.
- **No telemetry.** Besides your provider, the app only contacts models.dev, for the model list, GitHub, to
  look for new versions (**Settings** has a switch for that), open-vsx.org, when you open the Extensions
  panel, and nodejs.org, only if you choose to download Node.js there. No key or personal data is sent.
- **Extensions with their own code and MCP servers** connect to whatever they need by themselves: see each one's privacy policy.
- Settings are in `~/.codegravity`. **Settings → Log Out** deletes them.

## Build it yourself

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) and
[what Tauri needs on your system](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev      # run it while you edit
npm run build    # the installer for your system, in app/
```

```
src/            Interface: React, Monaco, Zustand, Tailwind
src-tauri/      Backend: Rust and Tauri
tests/e2e/      Tests that use the built app like a person would
docs/           Architecture and pictures
```

[Architecture](docs/ARCHITECTURE.md) explains how it works inside, [Contributing](CONTRIBUTING.md) how to
help, and the [Changelog](CHANGELOG.md) what changed.

## Known limits

- The macOS and Linux versions are new. Each one is built, opened and checked automatically, but Windows is where the
  app gets its full tests and its daily use. Please [report](https://github.com/sebitas80/codegravity/issues) what fails.
- On Linux there is no version for ARM processors yet.
- Document previews come close to the original, not identical. Some files of Office 97-2003 are only read in part, and
  the animations of `.ppt` and `.odp` files are not played. PowerPoint 95 files don't open.
- Breakpoints and variables need an extension that debugs your language; without one, F5 only runs the file or `pdb`.
- Some extensions can't work: notebooks such as Jupyter, Microsoft's that only run in VS Code (Pylance, Copilot, C/C++)
  and the ones that rely on a part of VS Code that CodeGravity doesn't have. Each one's log says what it missed.

## License

[GNU AGPL v3](LICENSE); the parts by others are in [Third-party notices](THIRD-PARTY-NOTICES.md). CodeGravity is open source: you can install, modify, share and build plugins. If you distribute a modified version, or let people use it over a network, you must offer its source under the same license.

### Credit

Keep the attribution in [NOTICE](NOTICE). If you publish a modified version, please mention sebitas80.
