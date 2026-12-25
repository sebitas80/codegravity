/// <reference types="vite/client" />

// Monaco's per-language UI strings: side-effect modules that set globalThis._VSCODE_NLS_MESSAGES.
declare module 'monaco-editor/esm/nls.messages.*.js'

/** The file icons the app uses, picked at build time (see vite.config.ts). */
declare module 'virtual:file-icons' {
  const icons: Parameters<typeof import('@iconify/react').addCollection>[0]
  export default icons
}

/** The version in package.json. */
declare const __APP_VERSION__: string
