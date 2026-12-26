// Brings the installers that GitHub made for macOS and Linux to app/, and signs them here, so that the key
// never leaves this computer: node scripts/release.mjs <id of the workflow run>
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeLatest } from './latest.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const app = join(root, 'app')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim()

const run = process.argv[2]
const asked = spawnSync('gh', ['run', 'view', run, '--json', 'headSha,conclusion'], { cwd: root, encoding: 'utf8' })
const { headSha, conclusion } = JSON.parse(asked.stdout || '{}')
if (conclusion !== 'success' || headSha !== git('rev-parse', 'HEAD')) throw new Error(`That run is not a good one of this commit: ${conclusion} ${headSha} ${asked.stderr}`)
// gh doesn't replace files, and an installer left from an earlier try must not be the one that gets signed.
for (const end of ['mac.dmg', 'mac.app.tar.gz', 'linux.AppImage', 'linux.deb', 'linux.rpm']) {
  for (const sig of ['', '.sig']) rmSync(join(app, `CodeGravity-${version}-${end}${sig}`), { force: true })
}
for (const name of ['installers-macos', 'installers-linux']) {
  const got = spawnSync('gh', ['run', 'download', run, '--name', name, '--dir', app], { cwd: root, stdio: 'inherit' })
  if (got.status !== 0) process.exit(1)
}

function sign(name) {
  const file = join(app, name)
  if (!existsSync(file)) throw new Error(`Missing: ${file}`)
  const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(join(homedir(), '.codegravity-signing', 'updater.key'), 'utf8').trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' }
  const signed = spawnSync(process.execPath, [join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'signer', 'sign', file], { cwd: root, env, encoding: 'utf8' })
  if (signed.status !== 0) throw new Error(signed.stderr)
  return [name, readFileSync(`${file}.sig`, 'utf8')]
}
const mac = sign(`CodeGravity-${version}-mac.app.tar.gz`)
const appImage = sign(`CodeGravity-${version}-linux.AppImage`)
writeLatest(version, {
  'darwin-aarch64': mac,
  'darwin-x86_64': mac,
  'linux-x86_64': appImage,
  'linux-x86_64-deb': sign(`CodeGravity-${version}-linux.deb`),
  'linux-x86_64-rpm': sign(`CodeGravity-${version}-linux.rpm`)
})
