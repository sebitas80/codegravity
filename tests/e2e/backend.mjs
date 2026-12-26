// Exercises the Rust backend through the interface's own API, plus the agent with a fake local model that only writes text.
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

const seen = []
let reply = ''
const fake = http.createServer((req, res) => {
  let body = ''
  req.on('data', d => { body += d }).on('end', () => {
    seen.push(JSON.parse(body || '{}'))
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: Array.isArray(reply) ? reply.shift() ?? 'fin' : reply }, finish_reason: 'stop' }] }))
  })
})
// Any free port: a real Ollama may have its own.
await new Promise(r => fake.listen(0, '127.0.0.1', r))

const app = await launch('main', 9332, { username: 'test', nickname: '', workspacePath: ws, provider: 'ollama', model: 'fake', modelAuto: false, apiKeys: { ollama: `http://127.0.0.1:${fake.address().port}` }, textOnlyModels: ['ollama::fake'], theme: 'dark', language: 'es', paidTier: {}, modelStatus: {} })
const { js, until, key, type, click } = app
const api = (fn, ...a) => js(`return await window.codegravity.${fn}(${a.map(x => JSON.stringify(x)).join(',')})`)
try {
  await until(`document.body.innerText.includes('code.js')`, 15000)
  const saves = await js(`const base = (await window.codegravity.loadConfig()).config; let bad = 0
    for (let r = 0; r < 50; r++) { const all = await Promise.all([1, 2, 3].map(n => window.codegravity.saveConfig({ ...base, nickname: r + '-' + n }))); if (all.some(a => !a.success) || (await window.codegravity.loadConfig()).config.nickname !== r + '-3') bad++ }
    await window.codegravity.saveConfig(base); return bad`)
  check('saving several times at once keeps the last one', saves === 0, saves)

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
  const log = (await api('gitLog', ws, 0, 50)).commits
  check('history', log.length === 1 && log[0].subject === 'primero "con comillas"' && log[0].author === 't', log)
  r = await api('gitCommitFiles', ws, log[0].hash)
  check('files of a commit, with accents', r.files.some(f => f.path === 'app/año nuevo.txt' && f.status === 'A') && r.files.length === 6, r)
  const [head, index, before] = [await api('gitShow', ws, 'HEAD', 'app/both.txt'), await api('gitShow', ws, 'index', 'app/both.txt'), await api('gitShow', ws, log[0].hash + '^', 'app/both.txt')]
  check('versions of a file', head.content.trim() === 'uno' && index.content.trim() === 'dos' && before.content === '', [head, index, before])
  r = await api('gitDiffText', ws)
  check('the diff for the AI is the staged one', r.diff.includes('+dos') && !r.diff.includes('+tres'), r)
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
  {
    await click('code.js', 'span'); await sleep(800)
    const idle = () => until(`!document.querySelector('button[title="Detener"]')`, 10000)
    const send = async text => { await idle(); await js(`document.querySelector('textarea[placeholder*="/init"]').focus()`); await type(text); await key('Enter') }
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

    // --- the agent by itself ---
    fs.writeFileSync(path.join(ws, 'suma.cjs'), 'module.exports = (a, b) => a - b\n')
    fs.writeFileSync(path.join(ws, 'prueba.cjs'), "if (require('./suma.cjs')(2, 2) !== 4) { console.error('SALIÓ MAL'); process.exit(1) }\nconsole.log('SALIÓ BIEN')\n")
    fs.writeFileSync(path.join(ws, '.env'), 'CLAVE=supersecreto\n')
    const lastUser = () => seen.at(-1).messages.filter(m => m.role === 'user').at(-1).content
    await send('/clear')
    reply = ['Miro el proyecto.\n<<<LIST: .>>>\n<<<READ: suma.cjs>>>\n<<<SEARCH: supersecreto>>>\n<<<READ: ../../../lib.mjs>>>',
      '<<<RUN: node prueba.cjs>>>',
      'La resta era el error.\n<<<FILE: suma.cjs>>>\nmodule.exports = (a, b) => a + b\n<<<END_FILE>>>\n<<<RUN: node prueba.cjs>>>',
      'Ahora la suma anda.']
    await send('arregla la suma')
    check('asks before running a command', await until(`document.body.innerText.includes('¿Puedo ejecutar este comando?')`, 8000))
    const looked = lastUser()
    check('reads and lists without asking', looked.includes('a - b') && looked.includes('web/'), looked)
    check('cannot read outside the folder', looked.includes('outside the open folder') && !looked.includes('taskkill'))
    check('a search does not reveal .env', looked.includes('No results.') && !looked.includes('CLAVE'))
    await app.shot('shot-agent-ask.png')
    await click('Permitir', 'button')
    check('sees the error and proposes the fix', await until(`document.body.innerText.includes('Cambios propuestos: suma.cjs')`, 8000) && /SALIÓ MAL[^]*Exit code: 1/.test(lastUser()), lastUser())
    await click('Aceptar cambios', 'button')
    await click('Permitir', 'button')
    check('tests its own fix', await until(`document.body.innerText.includes('Ahora la suma anda.')`, 8000) && /SALIÓ BIEN[^]*Exit code: 0/.test(lastUser()), lastUser())
    check('the conversation alternates', seen.at(-1).messages.filter(m => m.role !== 'system').every((m, i) => m.role === (i % 2 ? 'assistant' : 'user')))
    await app.shot('shot-agent-done.png')

    reply = ['<<<READ: .env>>>', 'Entendido.']
    await send('lee el .env')
    await click('No permitir', 'button')
    check('a refused .env never reaches the model', await until(`document.body.innerText.includes('Entendido.')`, 8000) && lastUser().includes('did not allow') && !JSON.stringify(seen.at(-1)).includes('CLAVE='))

    await js(`document.querySelector('button[title="Preguntarme antes de"]').click()`)
    await click('Cambiar archivos', 'label'); await click('Ejecutar comandos', 'label')
    await app.shot('shot-agent-permissions.png')
    await js(`document.querySelector('.fixed.inset-0').click()`)
    reply = ['<<<FILE: solo.txt>>>\nhola\n<<<END_FILE>>>\n<<<RUN: type solo.txt>>>', 'Hecho sin preguntar.']
    await send('hacelo solo')
    check('with the switches off it asks nothing', await until(`document.body.innerText.includes('Hecho sin preguntar.')`, 8000) && /hola[^]*Exit code: 0/.test(lastUser()), lastUser())
    // An antivirus can hold the file, and the app then insists for up to five seconds.
    let asks
    for (let i = 0; i < 14 && asks !== '{"read":false,"write":false,"run":false,"mcp":true}'; i++) { if (i) await sleep(500); asks = JSON.stringify((await api('loadConfig')).config.agentAsk) }
    check('the switches are saved', asks === '{"read":false,"write":false,"run":false,"mcp":true}', asks)

    reply = ['<<<RUN: ping -n 5 127.0.0.1 >nul & echo tarde> tarde.txt>>>', 'NO DEBERÍA SEGUIR']
    await send('algo largo'); await until(`!!document.querySelector('.animate-spin')`, 5000); await sleep(400)
    await js(`document.querySelector('button[title="Detener"]').click()`)
    const stopped = await idle(); await sleep(5000)
    check('stopping ends the command too', stopped && !fs.existsSync(path.join(ws, 'tarde.txt')) && !(await js(`return document.body.innerText.includes('NO DEBERÍA')`)))

    // --- source control panel ---
    await js(`document.querySelector('button[title="Control de Versiones"]').click()`)
    await click('index.html', 'span')
    check('a changed file opens as a comparison', await until(`document.querySelectorAll('.monaco-diff-editor .view-lines').length === 2 && document.body.innerText.includes('index.html (Cambios)')`, 8000))
    await sleep(800); await app.shot('shot-git-diff.png')
    await click('Historial', 'button'); await click('primero "con comillas"', 'p'); await click('Dockerfile', 'span')
    check('a commit opens its changes', await until(`/Dockerfile \\([0-9a-f]{7}\\)/.test(document.body.innerText) && document.querySelector('.monaco-diff-editor')?.innerText.includes('needle')`, 8000))
    reply = '```\nArregla la suma\n```'
    await js(`document.querySelector('button[title="Escribir el mensaje con IA"]').click()`)
    check('the AI writes the commit message', await until(`[...document.querySelectorAll('textarea')].some(t => t.value === 'Arregla la suma')`, 8000) && !JSON.stringify(seen.at(-1)).includes('supersecreto'))
    await app.shot('shot-git-history.png')
  }
} catch (err) { check('script finished', false, err.stack.slice(0, 400)); await app.shot('shot-fail-main.png').catch(() => {}) }
finally { fake.close(); fake.closeAllConnections(); app.stop(); summary(app) }
