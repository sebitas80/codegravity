// After the app has been open: node check.mjs <settings folder>. Did it read them, encrypt the keys and write them back?
import fs from 'node:fs'
import path from 'node:path'

const file = path.join(process.argv[2], 'config.json')
const text = fs.readFileSync(file, 'utf8')
const config = JSON.parse(text)
const checks = {
  'the settings were read and written back': !!config.savedAt && config.username === 'demo',
  'the keys are encrypted': !!config.secrets && !text.includes('a-key-in-plain-text'),
  'the file is only for its owner': (fs.statSync(file).mode & 0o077) === 0
}
for (const [name, ok] of Object.entries(checks)) console.log(ok ? 'PASS' : 'FAIL', name)
if (Object.values(checks).includes(false)) { console.log(Object.keys(config)); process.exit(1) }
