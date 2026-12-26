// Publishes the version on GitHub, with its notes, its installers and what was measured in it, which the web page
// shows: npm run build, npm run measure, git push, scripts/release.mjs, and then: node scripts/publish.mjs
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const app = join(root, 'app')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = [`Setup-${version}.exe`, ...['mac.dmg', 'mac.app.tar.gz', 'linux.AppImage', 'linux.deb', 'linux.rpm'].map(end => `${version}-${end}`)]
  .map(end => join(app, `CodeGravity-${end}`)).concat(join(app, 'latest.json'))
const missing = files.filter(file => !existsSync(file))
if (missing.length) throw new Error(`Missing: ${missing.join(', ')}`)
const latest = JSON.parse(readFileSync(join(app, 'latest.json'), 'utf8'))
if (latest.version !== version || Object.keys(latest.platforms).length !== 6) throw new Error('latest.json is not complete: run scripts/release.mjs first')
const figures = JSON.parse(readFileSync(join(app, 'figures.json'), 'utf8'))
if (figures.version !== version) throw new Error(`The figures are of ${figures.version}: run npm run measure`)
const notes = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/^## /m).find(part => part.startsWith(`${version} `))
if (!notes) throw new Error(`CHANGELOG.md says nothing about ${version}`)

const notesFile = join(app, 'notes.md')
writeFileSync(notesFile, `${notes.slice(notes.indexOf('\n')).trim()}\n\n<!-- figures ${JSON.stringify(figures)} -->\n`)
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
const made = spawnSync('gh', ['release', 'create', `v${version}`, ...files, '--target', commit, '--title', `CodeGravity ${version}`, '--notes-file', notesFile], { cwd: root, stdio: 'inherit' })
process.exit(made.status ?? 1)
