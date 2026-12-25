# Contributing

Ideas, bug reports and pull requests are welcome. Please follow the [code of conduct](CODE_OF_CONDUCT.md), and
report security problems [in private](SECURITY.md).

## Set up

You need [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs), and on Windows the
[Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) ("Desktop
development with C++").

```bash
npm install
npm run dev
```

The interface reloads as you edit `src/`. Rust changes rebuild and restart the app.

## Before opening a pull request

```bash
npm run check      # types and Rust tests
npm run build      # the app and its installer
npm run test:e2e   # uses the built app like a person would
```

- Text shown to people goes in `src/i18n/locales/`, in all 14 languages. The build fails if one is missing.
- If you change a shortcut or a feature, update `docs` and `shortcuts` in those same files: they are
  what Help shows.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts fit together.

## Adding a language

1. Copy `src/i18n/locales/en.ts` to `<code>.ts` and translate `ui`, `docs` and `shortcuts`.
2. Add the code to `Language` in `src/types/index.ts` and to `LOCALES` in `src/i18n/locales/index.ts`.
   It then appears in Settings.

## Adding an AI provider

If its API is compatible with OpenAI's, add its address to `base_url` in `src-tauri/src/ai.rs`, its
[models.dev](https://models.dev) name to `CATALOG_IDS` in `catalog.rs`, and its entry in
`src/ai/providers.ts`.
