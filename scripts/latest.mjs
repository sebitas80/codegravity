// app/latest.json: what installed copies read, from the latest GitHub release, to know if there is a new version.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../app/latest.json', import.meta.url))

/** `files`: for each system, the name of its file and its signature. Adds to what this version already had. */
export function writeLatest(version, files) {
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const platforms = old.version === version ? old.platforms : {}
  for (const [system, [name, signature]] of Object.entries(files)) {
    platforms[system] = { signature, url: `https://github.com/sebitas80/codegravity/releases/download/v${version}/${name}` }
  }
  writeFileSync(file, JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2))
  console.log(`Update file: ${file} (${Object.keys(platforms).join(', ')})`)
}
