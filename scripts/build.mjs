// Builds the app and its installer for the system it runs on: npm run build
// The ones for macOS and Linux are made by .github/workflows/build.yml; scripts/release.mjs signs and gathers them.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeLatest } from './latest.mjs'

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

const app = join(root, 'app')
mkdirSync(app, { recursive: true })
const copy = (from, name) => {
  const to = join(app, name)
  copyFileSync(from, to)
  console.log(`\nInstaller: ${to} (${(statSync(to).size / 1048576).toFixed(1)} MB)`)
}

const target = args.includes('--target') ? args[args.indexOf('--target') + 1] : ''
const bundle = join(root, 'src-tauri', 'target', target, 'release', 'bundle')
const only = (folder, ending) => {
  const found = readdirSync(join(bundle, folder)).filter(name => name.endsWith(ending) && (name.includes(version) || ending === '.app'))
  if (found.length !== 1) throw new Error(`Expected one ${ending} of ${version} in ${folder}: ${found}`)
  return join(bundle, folder, found[0])
}

if (process.platform === 'win32') {
  const built = only('nsis', '-setup.exe')
  copy(built, `CodeGravity-Setup-${version}.exe`)
  if (signs) writeLatest(version, { 'windows-x86_64': [`CodeGravity-Setup-${version}.exe`, readFileSync(`${built}.sig`, 'utf8')] })
} else if (process.platform === 'darwin') {
  copy(only('dmg', '.dmg'), `CodeGravity-${version}-mac.dmg`)
  // What installed copies download to update themselves.
  const packed = join(app, `CodeGravity-${version}-mac.app.tar.gz`)
  const tar = spawnSync('tar', ['-czf', packed, '-C', dirname(only('macos', '.app')), 'CodeGravity.app'], { stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } })
  if (tar.status !== 0) process.exit(1)
} else {
  copy(only('appimage', '.AppImage'), `CodeGravity-${version}-linux.AppImage`)
  copy(only('deb', '.deb'), `CodeGravity-${version}-linux.deb`)
  copy(only('rpm', '.rpm'), `CodeGravity-${version}-linux.rpm`)
}
