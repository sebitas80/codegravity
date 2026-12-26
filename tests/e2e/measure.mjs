// Start-up time and memory of the built app: npm run measure
// "Usable" means the workspace's file is listed in the explorer. Memory is the private memory of
// every process of the app, nine seconds later. The first run creates the browser profile, so it is slower:
// it is shown apart and left out of the medians.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { EXE, ROOT, freshDir, sleep } from './lib.mjs'

const RUNS = 6
const base = freshDir('measure')
const ws = path.join(base, 'workspace')
const cfg = path.join(base, 'cfg')
fs.mkdirSync(ws)
fs.mkdirSync(cfg)
fs.writeFileSync(path.join(ws, 'index.ts'), 'export const a: number = 1\n')
fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ username: 'demo', workspacePath: ws, provider: 'ollama', model: 'x', theme: 'dark', language: 'en' }))

function memory(root) {
  const list = execFileSync('powershell', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.PrivatePageCount),$($_.Name)" }'], { encoding: 'utf8', maxBuffer: 1e8 })
  const all = list.trim().split(/\r?\n/).map(line => line.split(','))
  const queue = [String(root)]
  let bytes = 0
  while (queue.length) {
    const id = queue.shift()
    for (const [pid, parent, size, name] of all) {
      // The shell in the terminal panel isn't part of the app.
      if (pid === id && !/^(cmd|conhost|OpenConsole)/i.test(name)) bytes += +size
      if (parent === id && pid !== id) queue.push(pid)
    }
  }
  return Math.round(bytes / 1048576)
}

const results = []
for (let run = 0; run < RUNS; run++) {
  const port = 9500 + run
  const started = Date.now()
  const child = spawn(EXE, [], {
    stdio: 'ignore',
    env: {
      ...process.env, CODEGRAVITY_CONFIG_DIR: cfg, WEBVIEW2_USER_DATA_FOLDER: path.join(base, 'profile'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`
    }
  })
  let page
  while (!page && Date.now() - started < 20000) {
    await sleep(15)
    page = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null)
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok, bad) => { socket.onopen = ok; socket.onerror = bad })
  let id = 0
  const waiting = new Map()
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m.result?.result?.value) }
  const js = expression => new Promise(ok => { waiting.set(++id, ok); socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })) })
  while (!await js(`document.body?.innerText.includes('index.ts')`) && Date.now() - started < 20000) await sleep(10)
  const usable = Date.now() - started
  await sleep(9000)
  const mb = memory(child.pid)
  results.push({ usable, mb })
  console.log(`run ${run + 1}: usable in ${usable} ms, ${mb} MB`)
  socket.close()
  execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  await sleep(1000)
}
const later = results.slice(1)
const median = key => later.map(r => r[key]).sort((a, b) => a - b)[Math.floor(later.length / 2)]
console.log(`first launch: usable in ${results[0].usable} ms`)
console.log(`median of the other ${later.length}: usable in ${median('usable')} ms, ${median('mb')} MB`)

// scripts/publish.mjs sends these with the release, and the web page shows them.
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const size = file => +(fs.statSync(file).size / 1048576).toFixed(1)
fs.writeFileSync(path.join(ROOT, 'app', 'figures.json'), JSON.stringify({
  version, installer: size(path.join(ROOT, 'app', `CodeGravity-Setup-${version}.exe`)), disk: size(EXE),
  start: +(median('usable') / 1000).toFixed(2), first: +(results[0].usable / 1000).toFixed(1), memory: median('mb')
}))
