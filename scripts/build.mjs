// Builds the app and its installer: npm run build
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// Rust writes source paths into the program for its error messages. These would publish the
// name of whoever builds it, so they are replaced by neutral ones.
const flags = [`--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${root}=codegravity`]
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') }

const tauri = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const result = spawnSync(process.execPath, [tauri, 'build', ...process.argv.slice(2)], { cwd: root, env, stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)

const name = `CodeGravity_${version}_x64-setup.exe`
const target = join(root, 'app', `CodeGravity-Setup-${version}.exe`)
mkdirSync(dirname(target), { recursive: true })
copyFileSync(join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis', name), target)
console.log(`\nInstaller: ${target} (${(statSync(target).size / 1048576).toFixed(1)} MB)`)
