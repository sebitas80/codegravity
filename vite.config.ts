import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'

const root = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/**
 * `virtual:file-icons`: only the icons src/utils/fileIcon.ts can ask for. The whole vscode-icons
 * set is 3.8 MB of JSON that would have to be parsed every time the app starts.
 */
function fileIcons(): Plugin {
  const id = 'virtual:file-icons'
  return {
    name: 'file-icons',
    resolveId: source => (source === id ? '\0' + id : undefined),
    load(source) {
      if (source !== '\0' + id) return
      const mapping = root('./src/utils/fileIcon.ts')
      this.addWatchFile(mapping)
      const names = new Set([...readFileSync(mapping, 'utf-8').matchAll(/'((?:file-type|default)-[\w-]+)'/g)].map(m => m[1]))
      const all = JSON.parse(readFileSync(root('./node_modules/@iconify-json/vscode-icons/icons.json'), 'utf-8'))
      const icons: Record<string, unknown> = {}
      for (const name of names) {
        const icon = all.icons[name] ?? all.icons[all.aliases?.[name]?.parent]
        if (!icon) this.error(`vscode-icons has no icon called "${name}"`)
        icons[name] = icon
      }
      return `export default ${JSON.stringify({ prefix: all.prefix, width: all.width, height: all.height, icons })}`
    }
  }
}

/** Monaco carries its own copy of DOMPurify, behind on security fixes: the app uses the package instead. */
function patchedDompurify(): Plugin {
  return {
    name: 'patched-dompurify',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source.endsWith('/dompurify/dompurify.js') && importer?.includes('monaco-editor')) return this.resolve('dompurify', undefined, { skipSelf: true })
    }
  }
}

export default defineConfig({
  plugins: [patchedDompurify(), react(), fileIcons()],

  resolve: { alias: { '@': root('./src') } },
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? JSON.parse(readFileSync(root('./package.json'), 'utf-8')).version) },
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  // The document viewer finds its own workers and WebAssembly by address, which bundling ahead breaks.
  optimizeDeps: { exclude: ['@silurus/ooxml', '@silurus/ooxml-opendocument', '@silurus/ooxml-legacy-office'] },
  worker: { format: 'es' },
  // The system's web view is always a current Chromium.
  build: { target: 'chrome120', chunkSizeWarningLimit: 8000 }
})
