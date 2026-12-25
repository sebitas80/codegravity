// Builds the app and its installer: npm run build
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// Rust writes source paths into the program for its error messages. These would publish the
// name of whoever builds it, so they are replaced by neutral ones.
const flags = [`--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${root}=codegravity`]
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') }

// Only the author has the key that signs updates. Without it the app builds just the same, but
// installed copies won't accept the result as an update.
const keyFile = join(homedir(), '.codegravity-signing', 'updater.key')
const signs = existsSync(keyFile)
if (signs) {
  env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, 'utf8').trim()
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= ''
}

const tauri = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const args = [tauri, 'build', ...(signs ? ['--config', '{"bundle":{"createUpdaterArtifacts":true}}'] : []), ...process.argv.slice(2)]
const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)

const built = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `CodeGravity_${version}_x64-setup.exe`)
const name = `CodeGravity-Setup-${version}.exe`
const target = join(root, 'app', name)
mkdirSync(dirname(target), { recursive: true })
copyFileSync(built, target)
console.log(`\nInstaller: ${target} (${(statSync(target).size / 1048576).toFixed(1)} MB)`)

if (signs) {
  // Installed copies read this file from the latest GitHub release.
  const url = `https://github.com/sebitas80/codegravity/releases/download/v${version}/${name}`
  const signature = readFileSync(`${built}.sig`, 'utf8')
  const latest = { version, pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature, url } } }
  writeFileSync(join(root, 'app', 'latest.json'), JSON.stringify(latest, null, 2))
  console.log(`Update file: ${join(root, 'app', 'latest.json')} (upload both to the release)`)
}
