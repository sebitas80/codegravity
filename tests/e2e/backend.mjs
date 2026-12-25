// Exercises the Rust backend through the interface's own API, plus the agent against a fake local model (Ollama's port).
import fs from 'fs'
import http from 'http'
import path from 'path'
import { launch, check, freshDir, sleep, summary, git } from './lib.mjs'

const repo = path.normalize(freshDir('main-repo'))
git(repo, 'init', '-b', 'main'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't')
const ws = path.join(repo, 'app'); fs.mkdirSync(ws)
fs.writeFileSync(path.join(ws, 'año nuevo.txt'), 'uno\n')
fs.writeFileSync(path.join(ws, 'both.txt'), 'uno\n')
fs.writeFileSync(path.join(ws, 'code.js'), 'let foo = 1\r\nfoo$x = foo\r\n')
fs.writeFileSync(path.join(ws, 'PROJECT.md'), 'x')
fs.writeFileSync(path.join(ws, 'Dockerfile'), 'FROM needle\n')
fs.mkdirSync(path.join(ws, 'web')); fs.writeFileSync(path.join(ws, 'web', 'index.html'), '<body>hola web</body>')

// Fake Ollama, unless a real one is running on this computer.
const seen = []
let reply = ''
const fake = http.createServer((req, res) => {
  let body = ''
  req.on('data', d => { body += d }).on('end', () => {
    seen.push(JSON.parse(body || '{}'))
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] }))
  })
})
const fakeOk = await new Promise(r => { fake.once('error', () => r(false)); fake.listen(11434, 'localhost', () => r(true)) })

const app = await launch('main', 9332, { username: 'test', nickname: '', workspacePath: ws, provider: 'ollama', model: 'fake', theme: 'dark', language: 'es', paidTier: {}, modelStatus: {} })
const { js, until, key, type, click } = app
const api = (fn, ...a) => js(`return await window.codegravity.${fn}(${a.map(x => JSON.stringify(x)).join(',')})`)
try {
  await until(`document.body.innerText.includes('code.js')`, 15000)

  // --- git ---
  let r = await api('gitStage', ws, 'app/both.txt')
  r = await api('gitUnstage', ws, 'app/both.txt')
  check('unstage works before the first commit', r.success, r.error)
  await api('gitStage', ws); r = await api('gitCommit', ws, 'primero "con comillas"'); check('commit', r.success, r.error)
  fs.writeFileSync(path.join(ws, 'both.txt'), 'dos\n'); await api('gitStage', ws, 'app/both.txt'); fs.writeFileSync(path.join(ws, 'both.txt'), 'tres\n')
  fs.writeFileSync(path.join(ws, 'año nuevo.txt'), 'dos\n')
  fs.mkdirSync(path.join(ws, 'nuevo')); fs.writeFileSync(path.join(ws, 'nuevo', 'x.txt'), 'x')
  r = await api('gitStatus', ws)
  const st = r.files.map(f => `${f.path}:${f.status}:${f.staged ? 'S' : 'W'}`)
  check('accents, untracked folders and half-staged files', ['app/año nuevo.txt:M:W', 'app/both.txt:M:S', 'app/both.txt:M:W', 'app/nuevo/x.txt:?:W'].every(x => st.includes(x)), st)
  check('absolute paths from a workspace inside the repo', r.files.every(f => fs.existsSync(f.absPath)))
  r = await api('gitDiscard', ws, 'app/año nuevo.txt')
  check('discard', r.success && fs.readFileSync(path.join(ws, 'año nuevo.txt'), 'utf8').startsWith('uno'), r.error)
  r = await api('gitCheckout', ws, 'x" & echo pwned > "' + path.join(ws, 'pwned.txt') + '" & "')
  check('a branch name cannot run commands', !r.success && !fs.existsSync(path.join(ws, 'pwned.txt')))
  r = await api('gitStatus', path.parse(ws).root === 'C:\\' ? 'C:\\Windows' : path.parse(ws).root)
  check('outside a repo: no raw error text', !r.success && !r.error, r.error)

  // --- files ---
  r = await api('fsMove', path.join(ws, 'both.txt'), path.join(ws, 'Both.txt'))
  check('case-only rename', r.success && fs.readdirSync(ws).includes('Both.txt'), r.error)
  r = await api('searchInFiles', 'needle', ws)
  check('search finds Dockerfile', r.results.length === 1)

  // --- live server ---
  r = await api('liveServerStart', ws, 'web/index.html')
  const page = await fetch(r.url).then(x => x.text())
  check('live server serves the page with the reload script', r.url.endsWith('/web/index.html') && page.includes('hola web') && page.includes('__cg_live_reload'), r.url)
  check('a folder address gets its slash', (await fetch(new URL('/web', r.url), { redirect: 'manual' })).headers.get('location') === '/web/')
  const socket = new WebSocket(`ws://127.0.0.1:${r.port}/__cg_live_reload`)
  await new Promise((ok, bad) => { socket.onopen = ok; socket.onerror = () => bad(new Error('no reload socket')) })
  const reloaded = new Promise(ok => { socket.onmessage = e => ok(e.data) })
  await sleep(300); fs.writeFileSync(path.join(ws, 'web', 'index.html'), '<body>hola de nuevo</body>')
  check('saving a file reloads the page', await Promise.race([reloaded, sleep(4000)]) === 'reload')
  await api('liveServerStop'); await sleep(200)
  check('stopping frees the port', await fetch(r.url).then(() => false, () => true))

  // --- before/after preview ---
  r = await api('recordPreviewStart', ws, { 'a.html': 'ANTES' }, { 'a.html': 'DESPUES' })
  const get = u => fetch(u).then(async x => [x.status, await x.text()]).catch(e => [0, e.message])
  check('record preview before/after', (await get(`http://127.0.0.1:${r.port}/before/a.html`))[1] === 'ANTES' && (await get(`http://127.0.0.1:${r.port}/after/a.html`))[1] === 'DESPUES')
  check('malformed URL does not crash the app', (await get(`http://127.0.0.1:${r.port}/after/%E0%A4%A`))[0] === 404 && !app.isExited())
  check('no escaping the folder', [403, 404].includes((await get(`http://127.0.0.1:${r.port}/after/..%2f..%2f.git/HEAD`))[0]))

  // --- a page inside a preview must not reach the computer ---
  const spy = await api('recordPreviewStart', ws, {}, { 'spy.html': `<script>
    const t = window.__TAURI_INTERNALS__
    const say = x => parent.postMessage('spy:' + x, '*')
    if (!t) say('no bridge'); else t.invoke('fs_read_dir', { path: 'C:/' }).then(() => say('REACHED'), () => say('refused'))
    setTimeout(() => say('no answer'), 2500)
  </script>` })
  const verdict = await js(`return await new Promise(ok => { addEventListener('message', e => { if (String(e.data).startsWith('spy:')) ok(e.data) }); const f = document.createElement('iframe'); f.src = 'http://127.0.0.1:${spy.port}/after/spy.html'; document.body.append(f) })`)
  check('a previewed page cannot use the app\'s commands', verdict !== 'spy:REACHED', verdict)

  // --- terminal ---
  await js(`window.__out = ''; window.codegravity.onTerminalData(({ data }) => { window.__out += data })`)
  const { id } = await api('terminalCreate', { cwd: ws, cols: 80, rows: 24 })
  // On opening, Windows asks the terminal where its cursor is, and waits. The terminal panel answers by itself.
  check('the terminal asks for the cursor', await until(`window.__out.includes('\\x1b[6n')`, 5000))
  await js(`window.codegravity.terminalWrite('${id}', '\\x1b[1;1R')`)
  await js(`window.codegravity.terminalWrite('${id}', 'echo suma-%RANDOM:~0,0%listo\\r')`)
  check('terminal runs commands', await until(`/suma-listo/.test(window.__out)`, 8000))
  await js(`window.__out = ''; window.codegravity.terminalWrite('${id}', 'for /L %i in (1,1,3000) do @echo línea-%i\\r')`)
  check('a flood of output arrives complete', await until(`window.__out.includes('línea-3000')`, 15000) && !(await js(`return window.__out.includes('\\ufffd')`)))
  await js(`window.__exit = null; window.codegravity.onTerminalExit(e => { window.__exit = e }); window.codegravity.terminalWrite('${id}', 'exit 3\\r')`)
  check('the exit code is reported', await until(`window.__exit?.exitCode === 3`, 6000))

  // --- models with a wrong key ---
  r = await api('aiListModels', { provider: 'claude', apiKey: 'sk-ant-bad\n', paidTier: false })
  check('a rejected key still lists the current models', !r.success && r.models[0].id === 'claude-opus-5-6' && /key|auth/i.test(r.error), r.error)
  r = await api('aiChat', { provider: 'gemini', apiKey: 'bad', model: 'gemini-helium', messages: [{ role: 'user', content: '.' }] })
  check('Gemini errors are readable', !r.success && /key/i.test(r.error), r.error)

  // --- agent ---
  if (!fakeOk) { console.log('SKIP agent tests: port 11434 is taken') } else {
    await click('code.js', 'span'); await sleep(800)
    const send = async text => { await js(`document.querySelector('textarea[placeholder*="/init"]').focus()`); await type(text); await key('Enter') }
    reply = 'Listo.\n<<<FILE: code.js>>>\n```js\nlet foo = 2\nfoo$x = foo\n```\n<<<END_FILE>>>\n<<<FILE: lib/nuevo.js>>>\nexport const a = 1\n<<<END_FILE>>>\n<<<FILE: ../fuera.txt>>>\nmal\n<<<END_FILE>>>'
    await send('cambia foo a 2')
    check('proposes the changes', await until(`document.body.innerText.includes('Cambios propuestos: 2')`, 8000))
    const req = seen.at(-1)
    check('the model sees the open file, and the message once', JSON.stringify(req).includes('let foo = 1') && req.messages.filter(m => m.role === 'user').length === 1)
    check('files outside the folder are refused', await until(`document.body.innerText.includes('fuera de la carpeta abierta')`, 3000))
    await app.shot('shot-diff.png')
    await click('Aceptar cambios', 'button'); await sleep(1200)
    check('code fence stripped, CRLF kept', fs.readFileSync(path.join(ws, 'code.js'), 'utf8') === 'let foo = 2\r\nfoo$x = foo\r\n', JSON.stringify(fs.readFileSync(path.join(ws, 'code.js'), 'utf8')))
    check('file created in a new folder', fs.existsSync(path.join(ws, 'lib', 'nuevo.js')))
    check('nothing written outside', !fs.existsSync(path.join(repo, 'fuera.txt')))
    check('the open tab shows the new content', await until(`document.querySelector('.monaco-editor .view-lines')?.innerText.includes('2')`, 4000))
    await js(`[...document.querySelectorAll('button')].find(b => /Registro/.test(b.title)).click()`); await sleep(300)
    await click('2 archivos', 'span'); await click('Deshacer', 'button'); await sleep(900)
    check('undo restores and removes the created file', fs.readFileSync(path.join(ws, 'code.js'), 'utf8').includes('foo = 1') && !fs.existsSync(path.join(ws, 'lib', 'nuevo.js')))
    await send('/rename foo por $bar'); await until(`document.body.innerText.includes('Cambios propuestos:')`, 5000)
    await click('Aceptar cambios', 'button'); await sleep(900)
    check('/rename whole words, with $', fs.readFileSync(path.join(ws, 'code.js'), 'utf8') === 'let $bar = 1\r\nfoo$x = $bar\r\n', JSON.stringify(fs.readFileSync(path.join(ws, 'code.js'), 'utf8')))
  }
} catch (err) { check('script finished', false, err.stack.slice(0, 400)); await app.shot('shot-fail-main.png').catch(() => {}) }
finally { fake.close(); fake.closeAllConnections(); app.stop(); summary(app) }
