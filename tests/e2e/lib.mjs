// Launches the built app (npm run build) with a throwaway profile and drives it over the DevTools protocol.
import { spawn, execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

export const ROOT = fileURLToPath(new URL('../..', import.meta.url))
export const EXE = process.env.CODEGRAVITY_EXE ?? path.join(ROOT, 'src-tauri', 'target', 'release', 'CodeGravity.exe')
/** Everything the tests create; ignored by git. */
export const RUN = path.join(ROOT, 'tests', 'e2e', '.run')
export const sleep = ms => new Promise(r => setTimeout(r, ms))

let pass = 0, fail = 0
export function check(name, ok, extra = '') {
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok && !extra ? '' : ' ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))}`)
}

export function freshDir(name) {
  const dir = path.join(RUN, name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** `prepare` gets the settings folder before the app starts. */
export async function launch(name, port, config, prepare) {
  const cfg = freshDir(name + '-cfg'), profile = freshDir(name + '-profile')
  if (config) fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify(config))
  prepare?.(cfg)
  const env = {
    ...process.env, CODEGRAVITY_CONFIG_DIR: cfg, CODEGRAVITY_NO_BROWSER: '1',
    WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`
  }
  const child = spawn(EXE, [], { env })
  let log = '', exited = false
  child.stdout.on('data', d => { log += d }); child.stderr.on('data', d => { log += d })
  child.on('exit', () => { exited = true })

  let target
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250)
    target = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null)
  }
  if (!target) throw new Error('app did not start: ' + log)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const waiting = new Map(), errors = []
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data)
    if (msg.id) { waiting.get(msg.id)?.(msg); waiting.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value ?? a.description).join(' '))
  }
  const send = (method, params = {}) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })) })
  await send('Runtime.enable'); await send('Page.enable')
  // Another program taking the focus of the screen must not take the keys of the test.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })

  async function js(expression) {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true })
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed')
    return r.result?.result?.value
  }
  async function until(expression, ms = 10000) {
    const end = Date.now() + ms
    while (Date.now() < end) { const v = await js(`return (${expression})`).catch(() => null); if (v) return v; await sleep(120) }
    return null
  }
  const CODES = { ',': 'Comma', '/': 'Slash', '`': 'Backquote', PageDown: 'PageDown', PageUp: 'PageUp', Enter: 'Enter', Escape: 'Escape' }
  const VK = { ',': 188, '/': 191, ' ': 32, '`': 192, PageDown: 34, PageUp: 33, Enter: 13, Escape: 27, Backspace: 8, Home: 36, End: 35, ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40 }
  async function key(k, mods = '') {
    const modifiers = (mods.includes('alt') ? 1 : 0) | (mods.includes('ctrl') ? 2 : 0) | (mods.includes('shift') ? 8 : 0)
    const letter = /^[a-z]$/i.test(k)
    const p = { key: k, code: letter ? 'Key' + k.toUpperCase() : CODES[k] ?? k, windowsVirtualKeyCode: letter ? k.toUpperCase().charCodeAt(0) : VK[k] ?? (/^F\d+$/.test(k) ? 111 + +k.slice(1) : 0), modifiers }
    const text = !modifiers && k.length === 1 ? k : k === 'Enter' ? '\r' : undefined
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...p, text })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p })
    await sleep(60)
  }
  const type = text => send('Input.insertText', { text })
  async function clickAt(x, y, button = 'left') {
    for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, x, y, button, clickCount: 1 })
    await sleep(80)
  }
  /** Clicks the first visible element whose own text matches exactly. */
  async function click(text, sel = 'button,span,div', button = 'left') {
    const pos = await until(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.textContent.trim() === ${JSON.stringify(text)} && e.getClientRects().length).pop(); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`, 5000)
    if (!pos) throw new Error('not found: ' + text)
    await clickAt(pos.x, pos.y, button)
  }
  async function shot(file) {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.resolve(RUN, file), Buffer.from(r.result.data, 'base64'))
  }
  function stop() { try { ws.close() } catch {} if (!exited) try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {} }
  return { js, until, key, type, click, clickAt, shot, stop, send, cfg, errors, isExited: () => exited, log: () => log }
}

export function summary(app) {
  const real = app ? app.errors.filter(e => !/Autofill|DevTools/.test(e)) : []
  if (real.length) console.log('RENDERER ERRORS:\n' + [...new Set(real)].slice(0, 8).join('\n').slice(0, 2500))
  console.log(`== ${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}
export function git(cwd, ...args) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) }
