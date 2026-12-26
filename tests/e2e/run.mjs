// Runs every suite, four at a time (more windows than that starve each other): npm run test:e2e
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EXE, RUN } from './lib.mjs'

if (!existsSync(EXE)) {
  console.error(`Build the app first (npm run build): ${EXE} doesn't exist.`)
  process.exit(1)
}
rmSync(RUN, { recursive: true, force: true })
const suites = ['backend', 'interface', 'first-run', 'settings', 'office', 'languages', 'extensions', 'extensions-code', 'agent']
const codes = []
for (const batch of [suites.slice(0, 4), suites.slice(4, 8), suites.slice(8)]) codes.push(...await Promise.all(batch.map(name => new Promise(done => {
  let out = ''
  const child = spawn(process.execPath, [fileURLToPath(new URL(`${name}.mjs`, import.meta.url))])
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  child.on('exit', code => { console.log(`\n### ${name}\n${out.trim()}`); done(code) })
}))))
process.exitCode = codes.some(Boolean) ? 1 : 0
