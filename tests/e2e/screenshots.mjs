// Takes the pictures of the documentation (docs/images) from the real app: npm run screenshots
// The project shown is made up, and the agent's answer comes from a scripted local model.
import fs from 'fs'
import http from 'http'
import path from 'path'
import { fileURLToPath } from 'url'
import { launch, sleep, git, freshDir } from './lib.mjs'

process.env.PROMPT = 'weather-app$G '
const images = fileURLToPath(new URL('../../docs/images/', import.meta.url))
// At the top of the drive, so the pictures show a short path that says nothing about this computer.
const demo = path.join(path.parse(images).root, 'codegravity-example')
if (fs.existsSync(demo)) throw new Error(`${demo} already exists: move it away first`)
const ws = path.join(demo, 'weather-app')
const put = (name, text) => { const file = path.join(ws, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }

const page = (accent, extra) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Weather</title>
    <style>
      body { font-family: system-ui; margin: 0; min-height: 100vh; display: grid; place-items: center; background: ${accent}; color: #fff }
      main { text-align: center }
      h1 { font-size: 72px; margin: 0; font-weight: 300 }
      .days { display: flex; gap: 12px; margin-top: 28px }
      .day { background: #ffffff26; border-radius: 14px; padding: 14px 18px }
    </style>
  </head>
  <body>
    <main>
      <p>Lisbon</p>
      <h1>21°</h1>
      <p>Mostly sunny</p>${extra}
    </main>
  </body>
</html>
`
const before = page('#5b6b7a', '')
const after = page('linear-gradient(160deg, #2b6cb0, #f6ad55)', `
      <div class="days">
        <div class="day">Mon<br>22°</div>
        <div class="day">Tue<br>19°</div>
        <div class="day">Wed<br>24°</div>
      </div>`)
put('index.html', before)
put('PROJECT.md', '# Weather app\n\nA small page that shows the forecast.\n')
put('README.md', '# Weather app\n\nShows the forecast for a city.\n')
put('package.json', '{\n  "name": "weather-app",\n  "version": "1.0.0",\n  "type": "module"\n}\n')
put('src/forecast.ts', `export interface Day {
  name: string
  high: number
  low: number
}

/** The average temperature of a day, in whole degrees. */
export function average(day: Day): number {
  return Math.round((day.high + day.low) / 2)
}

export function warmest(days: Day[]): Day | undefined {
  return days.reduce<Day | undefined>(
    (best, day) => (!best || day.high > best.high ? day : best),
    undefined
  )
}

export function describe(day: Day): string {
  if (day.high >= 30) return 'Hot'
  if (day.high >= 20) return 'Warm'
  return day.high >= 10 ? 'Mild' : 'Cold'
}
`)
put('src/main.js', `const days = [
  { name: 'Mon', high: 22, low: 14 },
  { name: 'Tue', high: 19, low: 12 },
  { name: 'Wed', high: 24, low: 15 }
]

for (const day of days) {
  console.log(\`\${day.name}  \${'█'.repeat(day.high)} \${day.high}°\`)
}
`)
put('styles/theme.css', ':root {\n  --sky: #2b6cb0;\n  --sun: #f6ad55;\n}\n')
git(ws, 'init', '-b', 'main'); git(ws, 'config', 'user.email', 'demo@example.com'); git(ws, 'config', 'user.name', 'demo')
git(ws, 'add', '-A'); git(ws, 'commit', '-m', 'Weather app')
git(ws, 'branch', 'forecast')

const reply = `I added a warm sky gradient and a three-day forecast below the current temperature.\n<<<FILE: index.html>>>\n${after}<<<END_FILE>>>`
const replies = [
  reply,
  'The page is sunnier now, with the next three days below.',
  "I'll look at how the forecast is built first.\n<<<LIST: src>>>\n<<<READ: src/forecast.ts>>>\n<<<SEARCH: warmest>>>",
  'The averages look right. Let me run it to be sure.\n<<<RUN: node src/main.js>>>',
  'It works: the three days print with their temperatures.'
]
const model = http.createServer((req, res) => {
  req.on('data', () => {}).on('end', () => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: replies.shift() }, finish_reason: 'stop' }] }))
  })
})
await new Promise((ok, bad) => { model.once('error', bad); model.listen(11435, 'localhost', ok) })

const settings = { username: 'demo', nickname: 'demo', workspacePath: ws, provider: 'ollama', apiKeys: { ollama: 'http://localhost:11435' }, model: 'llama3.2', textOnlyModels: ['ollama::llama3.2'], theme: 'dark', language: 'en', modelAuto: false }
let app
try {
  app = await launch('screenshots-welcome', 9340, null)
  await app.until(`!!document.querySelector('input[type=password]')`, 15000); await sleep(1500)
  await app.shot(path.join(images, 'welcome.png'))
  app.stop()

  app = await launch('screenshots-app', 9341, settings)
  const { js, until, click, key, type } = app
  const shot = async name => { await sleep(500); await app.shot(path.join(images, name + '.png')) }
  const button = (title) => js(`[...document.querySelectorAll('button')].find(b => b.title.startsWith(${JSON.stringify(title)})).click()`)
  await until(`document.body.innerText.includes('package.json')`, 15000); await sleep(1200)

  await click('src', 'span'); await until(`document.body.innerText.includes('forecast.ts')`)
  await click('main.js', 'span'); await sleep(900)
  await click('forecast.ts', 'span'); await sleep(900)
  await js(`document.querySelector('.xterm textarea').focus()`)
  await type('cls'); await key('Enter'); await sleep(400)
  await type('node src/main.js'); await key('Enter'); await sleep(1500)
  await shot('editor')

  await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Help').click()`); await sleep(200)
  await click('Documentation', 'button'); await shot('documentation'); await js(`document.querySelector('.fixed.inset-0 svg').closest('button').click()`)

  await click('index.html', 'span'); await sleep(900)
  await js(`document.querySelector('textarea[placeholder*="/init"]').focus()`)
  await type('Make the page look sunnier and add a three-day forecast'); await key('Enter')
  await until(`/Accept/.test(document.body.innerText)`, 8000); await sleep(600)
  await shot('agent-diff')
  await js(`[...document.querySelectorAll('button')].find(b => /^Accept/.test(b.textContent.trim())).click()`); await sleep(4000)
  await button('Agent Record'); await sleep(400)
  await js(`[...document.querySelectorAll('button')].find(b => /^index\\.html\\+/.test(b.textContent.trim())).click()`); await sleep(400)
  await js(`[...document.querySelectorAll('button')].find(b => /Live preview/i.test(b.textContent + b.title)).click()`); await sleep(1800)
  await shot('before-after')
  await js(`[...document.querySelectorAll('.fixed.inset-0 button')].find(b => b.querySelector('svg.lucide-x')).click()`); await sleep(300)

  await button('Explorer'); await click('forecast.ts', 'span'); await sleep(500)
  await js(`document.querySelector('textarea[placeholder*="/init"]').focus()`)
  await type('Check that the forecast works'); await key('Enter')
  await until(`document.body.innerText.includes('May I run this command?')`, 8000)
  await shot('agent-steps')
  await click('Allow', 'button'); await until(`document.body.innerText.includes('It works:')`, 8000)

  put('src/rain.ts', 'export const rain = 0.2\n')
  await button('Source Control'); await sleep(1200)
  await click('History', 'button'); await sleep(600); await click('Weather app', 'p'); await click('index.html', 'span'); await sleep(400)
  await js(`[...document.querySelectorAll('[title="index.html"]')][0].click()`); await sleep(1500)
  await shot('source-control')

  // The only picture that needs the internet: a theme from Open VSX.
  await js(`[...document.querySelectorAll('.lucide-x')].at(-1)?.closest('button')?.click()`)
  await click('forecast.ts', 'span').catch(() => {})
  await button('Extensions'); await until(`!!document.querySelector('button[title="Install"]')`, 15000)
  await js(`document.querySelector('input[placeholder^="Search ext"]').focus()`); await type('catppuccin'); await sleep(2500)
  await js(`document.querySelector('[title="Catppuccin.catppuccin-vsc"] button').click()`)
  await until(`document.body.innerText.includes('Only its themes')`, 20000); await click('Only its themes', 'button')
  await until(`document.body.innerText.includes('Catppuccin Mocha')`, 20000); await click('Catppuccin Mocha', 'span'); await sleep(1000)
  await shot('themes')

  await click('forecast.ts', 'span').catch(() => {}); await sleep(500)
  await js(`await window.codegravity.saveConfig({ ...(await window.codegravity.loadConfig()).config, provider: 'claude', model: 'claude-opus-5-6', modelAuto: true, theme: 'light' })`)
  app.stop()

  app = await launch('screenshots-light', 9342, { ...settings, provider: 'claude', model: 'claude-opus-5-6', modelAuto: true, theme: 'light' })
  await app.until(`document.body.innerText.includes('package.json')`, 15000); await sleep(3500)
  await app.click('README.md', 'span'); await sleep(900)
  await app.key('l', 'ctrl'); await sleep(500)
  await app.click('styles', 'span'); await sleep(300); await app.click('theme.css', 'span'); await sleep(900)
  await app.js(`[...document.querySelectorAll('button')].find(b => /OPUS/i.test(b.innerText)).click()`); await sleep(700)
  await app.shot(path.join(images, 'models-light.png'))
  app.stop()

  // Pixel Agents writes in the home folder: it gets an empty one.
  const home = path.normalize(freshDir('screenshots-home'))
  Object.assign(process.env, { USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') })
  for (const name of ['APPDATA', 'LOCALAPPDATA']) fs.mkdirSync(process.env[name], { recursive: true })
  app = await launch('screenshots-extensions', 9343, settings)
  await app.until(`document.body.innerText.includes('package.json')`, 15000)
  await app.click('src', 'span'); await app.click('forecast.ts', 'span'); await sleep(900)
  await app.js(`document.querySelector('button[title="Extensions"]').click()`)
  await app.until(`!!document.querySelector('[title="pablodelucca.pixel-agents"] button')`, 15000)
  await app.js(`document.querySelector('[title="pablodelucca.pixel-agents"] button').click()`)
  await app.until(`document.body.innerText.includes('runs its own code')`, 20000); await app.click('Install', 'button')
  await app.until(`document.body.innerText.includes('Running')`, 40000); await app.click('Pixel Agents', '[role=tab]'); await sleep(6000)
  await app.shot(path.join(images, 'extensions.png'))

  await app.js(`const i = [...document.querySelectorAll('input')].find(i => i.placeholder.startsWith('Search extensions')); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'js-debug'); i.dispatchEvent(new Event('input', { bubbles: true }))`)
  await app.until(`!!document.querySelector('[title="ms-vscode.js-debug"] button')`, 20000)
  await app.js(`document.querySelector('[title="ms-vscode.js-debug"] button').click()`)
  await app.until(`document.body.innerText.includes('runs its own code')`, 20000); await app.click('Install', 'button')
  await app.until(`!!document.querySelector('button[title="Run and debug"]')`, 60000)
  fs.mkdirSync(path.join(ws, '.vscode'), { recursive: true })
  fs.writeFileSync(path.join(ws, '.vscode', 'launch.json'), '{ "configurations": [{ "type": "pwa-node", "request": "launch", "name": "Forecast", "program": "${workspaceFolder}/src/main.js", "skipFiles": ["<node_internals>/**"] }] }')
  await app.js(`document.querySelector('button[title="Explorer"]').click()`); await app.click('main.js', 'span'); await sleep(1200)
  const spot = await app.js(`const m = document.querySelector('.monaco-editor .glyph-margin').getBoundingClientRect(), l = [...document.querySelectorAll('.monaco-editor .view-line')].find(l => l.innerText.includes('console.log')).getBoundingClientRect(); return { x: m.x + 9, y: l.y + 9 }`)
  await app.clickAt(spot.x, spot.y); await app.key('F5')
  await app.until(`document.querySelector('.debug-line') && document.body.innerText.includes('day:')`, 30000); await sleep(1500)
  await app.shot(path.join(images, 'debugging.png'))
  console.log(fs.readdirSync(images).join(', '))
} catch (err) { console.error(err); await app?.shot(path.join(images, '..', '..', 'tests', 'e2e', '.run', 'failed.png')).catch(() => {}); process.exitCode = 1 }
finally {
  app?.stop(); model.close(); model.closeAllConnections()
  await sleep(500)
  fs.rmSync(demo, { recursive: true, force: true })
}
