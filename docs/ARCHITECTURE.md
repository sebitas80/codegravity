# Architecture

CodeGravity is one Rust program that opens one window. The interface inside it is a React page
shown by the system's own web view (WebView2 on Windows, WebKit on macOS and Linux), so no browser is shipped with the app.

```mermaid
flowchart LR
  subgraph UI["Interface · React + Monaco (src/)"]
    C[Components] --> S[Zustand stores]
    C --> B["services/backend.ts<br/>window.codegravity"]
    S --> B
  end
  subgraph R["Backend · Rust (src-tauri/)"]
    CMD[commands.rs] --> F[files · search · git]
    CMD --> T[terminal]
    CMD --> A[ai · catalog]
    CMD --> K[config · secrets]
    CMD --> H[http: live_server · record_preview]
  end
  B <-->|Tauri IPC| CMD
  A <--> P[(AI providers<br/>models.dev)]
  F <--> D[(Disk · git)]
  T <--> SH[Shell]
  H <--> W[Your browser]
```

## The bridge

`src/services/backend.ts` is the only file that talks to Rust. It defines `window.codegravity`
(typed as `BackendAPI` in `src/types/index.ts`), and every function in it calls one command.

To add a command:

1. Write a `#[tauri::command]` function in the module it belongs to.
2. List it in `src-tauri/src/commands.rs`. `build.rs` reads the names from that file.
3. Allow it in `src-tauri/capabilities/default.json` (`my_command` becomes `allow-my-command`).
4. Add it to `BackendAPI` and to `backend.ts`.

Commands answer with `{ success, … , error? }`. An error the interface should translate has the
form `t:<translation key>[:<detail>]`, for example `t:agent.networkBlocked:openrouter.ai`.

## Backend modules

| Module | What it does |
| --- | --- |
| `window.rs` | Creates the frameless window, keeps it on the app's page, blocks browser shortcuts such as Ctrl+R, asks about unsaved files, and returns memory to the system when minimised. |
| `config.rs` | Reads and writes the settings file, atomically. File and folder dialogs. |
| `secrets.rs` | Encrypts API keys: with DPAPI on Windows, and elsewhere with a key that the system's keyring keeps. Reads the ones saved by version 0.1. |
| `mac.rs` | Only on macOS: the menu at the top of the screen, and the PATH of the user's shell. |
| `files.rs` | Everything the explorer and the editor do to files. Detects binary files and Windows-1252 text. |
| `search.rs` | Searches the workspace with every processor core. |
| `git.rs` | Runs the installed `git`, always with a list of arguments and never through a shell. |
| `shell.rs` | Runs the agent's commands, with a time limit, and stops them with everything they started. |
| `lsp.rs` | Starts language servers and carries their messages. Looks for them in PATH, never in the open folder. |
| `extensions.rs` | Searches Open VSX and unpacks extensions: only the data files, or everything if the person agreed to run its code. |
| `host.rs` | Starts the process of an extension with code, finds or downloads Node.js, and keeps the extensions' secrets encrypted. |
| `terminal.rs` | Terminal sessions through ConPTY. Output is grouped, so a flood of text doesn't freeze the window. |
| `ai.rs` | Calls the providers, turning one shape of conversation into each one's, cancels requests, and turns network failures into useful messages. |
| `stream.rs` | Puts together the answers that arrive piece by piece: text, tool calls and what was used. |
| `index.rs` | Finds code by what it's about: splits files into functions and sections, and ranks them by their words (BM25). In memory only. |
| `mcp.rs` | Starts MCP servers, or sends them messages over HTTP. `src/ai/mcp.ts` speaks the protocol. |
| `catalog.rs` | Keeps the model lists current. |
| `http.rs` | A small web server that only answers this computer. |
| `live_server.rs` | Serves the workspace and reloads the browser when a file changes. |
| `record_preview.rs` | Serves the "before" and "after" versions of the project for the Agent Record. |

## Starting fast

- The window stays hidden until the first real screen is ready, so there is no white flash.
- Monaco (the code editor) is a separate file, fetched right after the window appears. The PDF, Word,
  Excel and PowerPoint previews are fetched only when such a file is opened.
- Only the file icons the app uses are included. The `file-icons` plugin in `vite.config.ts` picks
  them out of the full set, which is 3.8 MB, at build time.
- TLS and the model catalogue are set up on their first use.

## Model lists that update themselves

Two sources are combined in `catalog.rs`:

- With a saved key, the provider's own `/models` endpoint says which models that key can call.
- [models.dev](https://models.dev), a public catalogue, supplies names, dates and prices. It is also
  the source when there is no key. The request carries no key and no personal data. Its answer is
  cached for an hour in `~/.codegravity/models-catalog.json`.

Models that can't chat (embeddings, images, speech…) are filtered out, and the rest are sorted newest
first. If you never picked a model by hand, the app follows the newest release of the same family.

## Security

- **API keys** are encrypted, and only your user on your computer can read them. The one exception is a Linux without a
  keyring, where they stay in a file with permissions for its owner only.
- **Permissions:** the commands are declared to Tauri's permission system and only the app's own page
  has them. A web page shown inside a preview can't call any. The tests check this.
- **Local servers** listen on `127.0.0.1` and refuse paths outside the workspace.
- **The agent** can only change files inside the open folder and, unless you turn the question off, nothing is written
  until you accept the diff.
- **MCP servers** run only after you add them; one listed inside a project is never started. Their settings are encrypted
  like the keys.
- **Links** open in your browser. The window never leaves the app.

## Tests

| Command | What it checks |
| --- | --- |
| `npm run check` | TypeScript types and the Rust unit tests. |
| `npm run test:e2e` | Starts the built app with throwaway settings and uses it: git, files, terminal, agent, previews, shortcuts, encryption. Needs `npm run build` first. |
| `tests/smoke/` | On macOS and Linux, in GitHub Actions: installs the app, opens it, takes a picture and checks its settings. |
| `npm run screenshots` | Takes the pictures of this documentation again. |

## A release

1. `npm run build` on Windows, with the signing key, makes the installer and `app/latest.json`. Then `npm run measure`
   writes `app/figures.json`.
2. Pushing makes GitHub build and check the macOS and Linux versions (`.github/workflows/build.yml`). It has no key.
3. `node scripts/release.mjs <run id>` downloads them, signs them and adds them to `latest.json`.
4. `node scripts/publish.mjs` makes the GitHub release: the notes of `CHANGELOG.md`, every installer, `latest.json` and,
   hidden in the notes, what was measured. The web page reads its figures from there.

## The agent

`runTurn` in `src/stores/agentStore.ts` is the whole loop: ask the model, use the tools of its reply, hand it the
results, and ask again until a reply uses none.

`src/ai/tools.ts` lists the tools. Models use them through their provider's own tool calling. The ones that can't
(the catalogue says so, or the provider refuses them) write the same calls as text, which `agentActions.ts` reads:
`<<<READ: …>>>`, `<<<EDIT: …>>>`, `<<<RUN: …>>>`. From there on both are the same.

- `performCall` and `performWrites` are the only ways to use a tool, and the places where permission is asked.
- `edits.ts` changes parts of a file. A text that isn't there, or is there twice, is explained to the model instead of
  guessed.
- During a task the conversation only grows: what was already sent isn't touched, because providers charge less for a
  beginning they have seen. Earlier tasks are told in short.
- `chat.ts` is the door for every call to a model: it counts what is spent and applies the monthly limit.
- `src/components/InlineEdit.tsx` is `Ctrl+K`: one question, outside the conversation.

## Documents

PDF, Office and OpenDocument files are drawn in the page, by `src/components/*Preview.tsx`, with nothing installed.

- `OfficePreview.tsx` shows Word, Excel, OpenDocument, `.doc` and `.ppt` files with `@silurus/ooxml`, which reads them with
  WebAssembly in a worker and draws them on a canvas, in the worker too on Windows. When it refuses a file, `Editor.tsx` puts another reader in its place:
  `docx-preview` for Word, `src/office/workbook.ts` (SheetJS, plus the styles of the file's XML) for sheets, and
  `DocPreview.tsx` (`@file-viewer/doc`) for `.doc` and `OldPptPreview.tsx` (`@web-ppt/core`) for `.ppt`. These two say
  that something may be missing. `src/office/readers.ts` hands the add-ons for old and OpenDocument files their pieces;
  on macOS and Linux it does so from memory, because they turn down the app's own `tauri://` addresses.
  `src/office/moduleWorkers.ts` makes the reader's workers start from a file of the app there, or WebKit stops them.
- `.pptx` files are drawn by `@aiden0z/pptx-renderer`. `src/office/deck.ts` adds to it the pictures inside SmartArt and
  the old Windows drawings. Only the slides near the view are kept drawn.
- `SlideShow.tsx` plays them: `@web-ppt/core` reads the transitions and animations, and its player moves the elements that
  the other library drew, found by the number each one has in the file.
- `src/office/metafile.ts` turns EMF and WMF drawings into PNG (`emf-converter`).
- What is drawn as HTML goes inside a shadow root (`src/office/shadow.ts`), so that the document's styles and the app's
  don't mix.
- A document is not trusted: web pages inside it are ignored, nothing it links to is loaded, and only web and mail links
  are kept. `tests/e2e/office.mjs` checks it.

## Language servers

`src/lsp/servers.ts` lists them: to support another language, add a line there. `client.ts` starts a server when
a file of its language opens and stops it a minute after the last one closes. `providers.ts` translates between
the protocol and Monaco.

## Extensions

`src/extensions/theme.ts` turns a VS Code theme into three: Monaco's, the terminal's and the interface's own colours.
VS Code themes name pieces of code with TextMate scopes and Monaco has far fewer names, so the match is close but not
exact. `icons.ts` does the same for icon themes.

An extension with code runs in a Node.js process of its own, shared only with the ones it depends on, never inside the
window. `src-tauri/host/host.cjs` is the
program that process runs: it loads the extension and gives it the `vscode` module. It talks to the window through
`host.rs`, with the same framing language servers use.

- `src/extensions/host.ts` starts and stops those processes and answers what they ask for: open a file, show a
  message, create a terminal, edit a document.
- `contributions.ts` reads the panels, commands, menus and shortcuts from `package.json`, and `when.ts` their conditions.
- The pages of an extension are served by its own process on 127.0.0.1, each under a secret address, and shown in a
  frame that can't reach the app.
- `languages.cjs` turns the providers an extension registers into messages, and `src/extensions/providers.ts` offers them
  to Monaco. `grammars.ts` registers the contributed languages and paints them with their TextMate grammars.
- `debug.cjs` speaks the Debug Adapter Protocol with each debugger; `src/extensions/debug.ts` keeps the breakpoints and
  what `DebugPanel.tsx` shows.
- `git.cjs` is the API of VS Code's Git extension, and `workbench.cjs` has tasks, tests, source controls, custom editors
  and sign-in.
- `editorBridge.ts` is the code editor as extensions see it: selections, edits, snippets, decorations.
- `installStore.ts` installs, outside any panel, so that nothing on screen can interrupt it.
- What the host doesn't have does nothing and is written down in the extension's log as "not available". Notebooks,
  comments and chat are the main ones missing.

There is no sandbox: like in VS Code, an extension can do whatever the person can. That's why installing one asks first.

## Updates

The app asks for `latest.json` in the newest GitHub release and offers its installer when the version is
higher. The updater (`src-tauri/src/update.rs`) only runs files signed with the author's key, whose public
half is in `tauri.conf.json`. `npm run build` signs the installer and writes `app/latest.json` when that key
is on the computer; without it the app builds the same, but installed copies won't take it as an update.
