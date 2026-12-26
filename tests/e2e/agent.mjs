// The agent with a model that uses tools the native way and answers bit by bit: a fake server shaped like OpenAI's.
import fs from 'fs'
import http from 'http'
import path from 'path'
import { fileURLToPath } from 'url'
import { launch, check, freshDir, sleep, summary } from './lib.mjs'

const ws = path.normalize(freshDir('agent-ws'))
const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(ws, name)), { recursive: true }); fs.writeFileSync(path.join(ws, name), text) }
const read = name => fs.readFileSync(path.join(ws, name), 'utf8')
const lines = Array.from({ length: 40 }, (_, i) => `const line${i} = ${i}`)
put('PROJECT.md', 'x')
put('big.js', lines.join('\r\n') + '\r\n')
put('src/session.js', `export function checkPassword(user, password) {\n  return hash(password) === user.hash\n}\n`)
put('src/chart.js', 'export function drawChart(canvas) {\n  canvas.clear()\n}\n')
put('.env', 'PASSWORD_HASH=supersecreto\n')

// Each reply: { text, calls: [[name, input]], usage, refuse, slow }
const seen = [], replies = []
const model = http.createServer((req, res) => {
  let body = ''
  req.on('data', d => { body += d }).on('end', async () => {
    const asked = JSON.parse(body)
    seen.push(asked)
    const reply = replies.shift() ?? { text: 'fin' }
    if (reply.refuse) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: reply.refuse } })); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const say = (delta, more = {}) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, ...more }] })}\n\n`)
    for (const word of (reply.text ?? '').split(/(?<= )/)) { say({ content: word }); if (reply.slow) await sleep(reply.slow) }
    for (const [index, [name, input]] of (reply.calls ?? []).entries()) {
      const json = typeof input === 'string' ? input : JSON.stringify(input)
      say({ tool_calls: [{ index, id: `c${seen.length}_${index}`, type: 'function', function: { name, arguments: '' } }] })
      for (let i = 0; i < json.length; i += 20) { say({ tool_calls: [{ index, function: { arguments: json.slice(i, i + 20) } }] }); if (reply.slow) await sleep(reply.slow) }
    }
    say({}, { finish_reason: reply.finish ?? (reply.calls ? 'tool_calls' : 'stop') })
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 200, ...reply.usage } })}\n\n`)
    res.end('data: [DONE]\n\n')
  })
})
// An MCP server on the network that answers in both ways the protocol allows.
let sessions = 0
const remote = http.createServer((req, res) => {
  let body = ''
  req.on('data', d => { body += d }).on('end', () => {
    const { id, method } = JSON.parse(body)
    if (method === 'initialize') { sessions++; res.setHeader('mcp-session-id', 's1') } else if (req.headers['mcp-session-id'] !== 's1' || req.headers['x-key'] !== 'k') { res.writeHead(400); res.end('no session'); return }
    if (id === undefined) { res.writeHead(202); res.end(); return }
    const result = method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {} } : method === 'tools/list' ? { tools: [{ name: 'photo', inputSchema: { type: 'object' } }] } : { content: [{ type: 'image', mimeType: 'image/png', data: 'QUJD' }] }
    if (method === 'tools/list') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })); return }
    res.setHeader('content-type', 'text/event-stream')
    res.write('data: {"jsonrpc":"2.0","method":"notifications/message"}\n\n')
    res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
  })
})
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)))
const [port, remotePort] = await Promise.all([listen(model), listen(remote)])

const app = await launch('agent', 9348, {
  username: 'test', workspacePath: ws, provider: 'ollama', model: 'fake', modelAuto: false, theme: 'dark', language: 'es', apiKeys: { ollama: `http://127.0.0.1:${port}` },
  agentAsk: { read: false, write: true, run: true, mcp: true }
})
const { js, until, key, type, click } = app
const config = async () => (await js(`return await window.codegravity.loadConfig()`)).config
// The settings, once they are as expected: saving insists for a few seconds if an antivirus holds the file.
const configWhen = async ready => { const start = Date.now(); for (;;) { const c = await config(); if (ready(c) || Date.now() - start > 8000) { console.log(`(on disk after ${Date.now() - start} ms)`); return c } await sleep(100) } }
const idle = () => until(`!document.querySelector('button[title="Detener"]')`, 15000)
const send = async text => { await idle(); await js(`document.querySelector('textarea[placeholder*="/init"]').focus()`); if (text) await type(text); await key('Enter') }
const says = (text, ms = 10000) => until(`document.body.innerText.includes(${JSON.stringify(text)})`, ms)
const results = () => seen.at(-1).messages.filter(m => m.role === 'tool').map(m => m.content)
try {
  await until(`document.body.innerText.includes('big.js')`, 15000)
  await click('big.js', 'span'); await sleep(1000)

  // --- looking, and changing part of a file ---
  replies.push(
    { text: 'Miro dónde está.', calls: [['find_code', { query: 'user login password hash' }], ['read_file', { path: 'big.js', from_line: 5, to_line: 6 }], ['read_file', { path: '../../lib.mjs' }], ['read_file', {}]] },
    { calls: [['edit_file', { path: 'big.js', edits: [{ old_text: 'const line4 = 4', new_text: 'const line4 = 44' }, { old_text: 'const line30 = 30\n', new_text: '' }] }], ['edit_file', { path: 'src/chart.js', edits: [{ old_text: 'no está', new_text: 'x' }] }]] },
    { text: 'Quedó listo el cambio.' })
  await send('cambia la línea 4')
  check('proposes only that change', await says('Cambios propuestos: big.js'))
  const [found, part, outside, wrong] = results()
  check('tools are offered the native way', seen[0].tools.length === 7 && seen[0].stream && !JSON.stringify(seen[0].messages).includes('<<<'))
  check('finds code by what it is about, never .env', found.startsWith('--- src/session.js') && !found.includes('supersecreto'), found)
  check('reads a range of lines', part.replace(/\r/g, '') === 'const line4 = 4\nconst line5 = 5', part)
  check('refuses what is outside, and wrong inputs', outside.includes('outside the open folder') && wrong.includes('Missing'), [outside, wrong])
  check('the open file is sent once', JSON.stringify(seen[0].messages).split('const line39').length === 2)
  await click('Aceptar cambios', 'button')
  check('finishes', await says('Quedó listo el cambio.'))
  check('the rest of the file is as it was', read('big.js') === lines.filter((_, i) => i !== 30).join('\r\n').replace('line4 = 4', 'line4 = 44') + '\r\n')
  check('a change that does not fit is explained', results().at(-1).includes('Read the file again') && results().at(-2) === 'Done.', results())
  check('what was sent before does not change', seen.slice(1).every((s, i) => JSON.stringify(s.messages).startsWith(JSON.stringify(seen[i].messages).slice(0, -1))))
  check('every call gets its answer', seen.at(-1).messages.flatMap(m => m.tool_calls ?? []).every(c => seen.at(-1).messages.some(m => m.tool_call_id === c.id)))
  check('the step shows how much changed', await until(`/Editó.*big\\.js.*\\+1 -2/s.test(document.querySelector('[data-step=edit_file][data-status=done]')?.innerText.replace(/\\n/g, ' '))`, 3000))
  await js(`document.querySelector('[data-step=edit_file][data-status=done] button').click()`)
  check('and opens to show the lines', await until(`document.querySelector('[data-step=edit_file][data-status=done]').innerText.includes('const line4 = 44') && !document.querySelector('[data-step=edit_file][data-status=done]').innerText.includes('line15')`, 3000))
  check('what it used is shown', await until(`/3[,.]6\\s(mil|K) tokens/i.test(document.querySelector('[data-usage]')?.innerText)`, 3000), await js(`return document.querySelector('[data-usage]')?.innerText`))
  await app.shot('shot-agent-native.png')

  // --- seeing it work ---
  replies.push({ text: 'Voy a escribir el archivo que me pediste ahora mismo', slow: 90, calls: [['write_file', { path: 'src/nuevo.js', content: 'x'.repeat(300) }]] }, { calls: [['run_command', { command: 'echo primero& ping -n 4 127.0.0.1 >nul& echo segundo' }]] }, { text: 'Terminado del todo.' })
  await send('crea algo')
  check('the answer appears while it is written', await until(`(t => t.includes('Voy a escribir') && !t.includes('ahora mismo'))(document.body.innerText)`, 4000))
  check('says which file it is writing', await until(`/Escribiendo src\\/nuevo\\.js…/.test(document.querySelector('[data-activity]')?.innerText)`, 6000))
  await click('Aceptar cambios', 'button'); await click('Permitir', 'button')
  check('shows what a command prints as it runs', await until(`document.querySelector('[data-step=run_command][data-status=running] [data-live]')?.innerText.includes('primero')`, 5000) && await until(`/Ejecutando[^]*[1-9]s/.test(document.querySelector('[data-step=run_command]')?.innerText)`, 4000))
  await app.shot('shot-agent-live.png')
  check('ends after the command', await says('Terminado del todo.') && /primero[^]*segundo[^]*Exit code: 0/.test(results().at(-1)))

  // --- a later message ---
  replies.push({ text: 'Sí.' })
  await send('¿quedó bien?'); await idle()
  const later = seen.at(-1).messages
  check('earlier steps are told in short', !later.some(m => m.tool_calls || m.role === 'tool') && JSON.stringify(later).includes('[Changed big.js: +1 -2 lines]'))
  replies.push({ calls: [['write_file', '{"path": "roto.js", "content": "a']], finish: 'length' })
  await send('algo enorme')
  check('a cut-off answer changes nothing', await says('quedó cortada') && !fs.existsSync(path.join(ws, 'roto.js')))

  // --- MCP ---
  const server = { command: process.execPath, args: [fileURLToPath(new URL('fake-mcp-server.mjs', import.meta.url))], env: { SHOUT_END: '!!!' } }
  await key(',', 'ctrl')
  await js(`document.querySelector('[data-section=mcp] button[title="Agregar un servidor"]').click()`); await sleep(200)
  await js(`document.querySelector('[data-section=mcp] textarea').focus()`)
  await type(JSON.stringify({ mcpServers: { 'mi voz': server, red: { url: `http://127.0.0.1:${remotePort}/mcp`, headers: { 'X-Key': 'k' } }, roto: { command: 'no-existe-este-programa' } } }))
  await js(`[...document.querySelectorAll('[data-section=mcp] button')].find(b => b.textContent === 'Agregar un servidor').click()`)
  check('MCP servers start, by program and by address', await until(`document.querySelectorAll('[data-section=mcp] [data-status=ready]').length === 2`, 10000))
  check('one that fails says why', await until(`document.querySelector('[data-server=roto]').innerText.includes('no está instalado')`, 3000))
  await js(`document.querySelector('[data-section=mcp]').scrollIntoView()`); await app.shot('shot-mcp.png')
  const withServers = await configWhen(c => c.mcpServers?.['mi voz'])
  check('their settings are stored encrypted', withServers.mcpServers?.['mi voz']?.env.SHOUT_END === '!!!' && !fs.readFileSync(path.join(app.cfg, 'config.json'), 'utf8').includes('SHOUT_END'))
  await js(`document.querySelector('.fixed.inset-0').click()`)
  replies.push({ calls: [['mcp__mi_voz__shout_loud', { text: 'hola' }], ['mcp__red__photo', {}]] }, { text: 'Gritado.' })
  await send('grita')
  check('asks before using one, showing the input', await says('¿Puedo usar esta herramienta?') && await says('mi voz · shout.loud {"text":"hola"}', 1000))
  await click('Permitir', 'button'); await sleep(500); await click('Permitir', 'button')
  check('the model gets the answer', await says('Gritado.') && results().at(-2) === 'HOLA !!!' && sessions === 1, results())
  check('and the image', JSON.stringify(seen.at(-1).messages.at(-1)).includes('data:image/png;base64,QUJD'))

  // --- images ---
  await js(`const canvas = document.createElement('canvas'); canvas.width = 3000; canvas.height = 1000; canvas.getContext('2d').fillRect(0, 0, 3000, 1000)
    const blob = await new Promise(ok => canvas.toBlob(ok)); const data = new DataTransfer(); data.items.add(new File([blob], 'a.png', { type: 'image/png' }))
    document.querySelector('textarea[placeholder*="/init"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))`)
  check('a pasted image is attached', await until(`document.querySelectorAll('[data-attached]').length === 1`, 4000))
  replies.push({ text: 'Es negra.' })
  await send('')
  await says('Es negra.')
  const url = seen.at(-1).messages.at(-1).content?.find?.(p => p.type === 'image_url')?.image_url.url ?? ''
  check('it reaches the model, made smaller', url && await js(`const i = new Image(); i.src = ${JSON.stringify(url)}; await i.decode(); return i.width`) === 1568)
  replies.push({ refuse: 'this model does not support image input' })
  await send('¿y ahora?')
  check('a model that cannot see says so', await says('no puede ver imágenes'))
  replies.push({ text: 'Sigo sin verla.' })
  await send('seguí')
  check('and the talk can go on without them', await says('Sigo sin verla.') && !JSON.stringify(seen.at(-1)).includes('image_url'))

  // --- a model without tools ---
  replies.push({ refuse: 'fake does not support tools' }, { text: 'Va por texto.\n<<<EDIT: src/chart.js>>>\n<<<OLD>>>\n  canvas.clear()\n<<<NEW>>>\n  canvas.reset()\n<<<END_EDIT>>>' }, { text: 'Hecho por texto.' })
  await send('usa reset')
  await click('Aceptar cambios', 'button')
  check('goes on through text', await says('Hecho por texto.') && read('src/chart.js') === 'export function drawChart(canvas) {\n  canvas.reset()\n}\n' && !(await js(`return document.body.innerText.includes('<<<')`)))
  check('its tools are described in the text, MCP ones too', !seen.at(-1).tools && seen.at(-1).messages[0].content.includes('mcp__mi_voz__shout_loud'))
  await idle(); await sleep(300)
  check('and it is remembered', JSON.stringify((await configWhen(c => c.textOnlyModels?.length)).textOnlyModels) === '["ollama::fake"]')

  // --- editing in place ---
  await click('session.js', 'span').catch(async () => { await click('src', 'span'); await click('session.js', 'span') }); await sleep(900)
  const code = () => js(`return document.querySelector('.monaco-editor .view-lines').innerText.replace(/\\u00a0/g, ' ')`)
  const focusCode = async () => { const p = await js(`const r = [...document.querySelectorAll('.monaco-editor .view-line')].find(l => l.innerText.includes('return')).getBoundingClientRect(); return { x: r.x + 60, y: r.y + 8 }`); await app.clickAt(p.x, p.y) }
  await focusCode(); await key('Home'); await key('End', 'shift')
  await key('k', 'ctrl')
  check('Ctrl+K opens the box', await until(`!!document.activeElement?.closest('[data-inline-edit]')`, 4000))
  replies.push({ text: '<<<CODE>>>\n  const same = hash(password) === user.hash\n  return same\n<<<END_CODE>>>' })
  await type('usa una variable'); await key('Enter')
  check('shows the change in place', await until(`document.querySelector('.inline-edit-removed')?.textContent.includes('return hash') && document.querySelectorAll('.inline-edit-added').length === 2`, 6000))
  check('sends the part and the instruction', /<<<PART>>>\n {2}return hash[^]*<<<END_PART>>>[^]*usa una variable/.test(seen.at(-1).messages.at(-1).content))
  await sleep(300); await app.shot('shot-inline.png')
  await key('Escape'); await sleep(300)
  check('Escape leaves it as it was', !(await code()).includes('const same') && !(await js(`return !!document.querySelector('[data-inline-edit], .inline-edit-removed')`)), await code())
  await focusCode(); await key('i', 'ctrl'); await until(`!!document.activeElement?.closest('[data-inline-edit]')`, 4000)
  replies.push({ text: '```js\n  return compare(user.hash, hash(password))\n```' })
  await type('compare'); await key('Enter'); await until(`!!document.querySelector('.inline-edit-added')`, 6000); await key('Enter'); await sleep(200)
  await key('s', 'ctrl'); await sleep(500)
  check('Enter keeps it', read('src/session.js') === 'export function checkPassword(user, password) {\n  return compare(user.hash, hash(password))\n}\n', read('src/session.js'))

  // --- spending ---
  await js(`document.querySelector('[data-spending]').click()`); await sleep(200)
  await js(`document.querySelector('input[placeholder="Sin límite"]').focus()`); await type('0,5'); await js(`document.activeElement.blur()`); await sleep(300)
  const saved = await configWhen(c => c.spendingLimit === 0.5)
  const month = Object.values(saved.spending)[0]
  check('spending is kept by month, local models for free', saved.spendingLimit === 0.5 && month.cost === 0 && month.tokens > 10000, saved.spending)
} catch (err) { check('script finished', false, err.stack.slice(0, 400)); await app.shot('shot-fail-agent.png').catch(() => {}) }
finally { for (const s of [model, remote]) { s.close(); s.closeAllConnections() } app.stop(); summary(app) }

// The limit, with a provider that isn't local: nothing may leave this computer.
const month = new Date().toLocaleDateString('sv').slice(0, 7)
const spent = await launch('agent-limit', 9349, {
  username: 'test', workspacePath: ws, provider: 'openai', model: 'gpt-5.5', modelAuto: false, theme: 'dark', language: 'es', apiKeys: { openai: 'x' },
  spending: { [month]: { tokens: 5, cost: 2 } }, spendingLimit: 1
})
try {
  await spent.until(`document.body.innerText.includes('big.js')`, 15000); await sleep(500)
  await spent.js(`document.querySelector('textarea[placeholder*="/init"]').focus()`); await spent.type('hola'); await spent.key('Enter')
  check('past the limit it does not ask', await spent.until(`document.body.innerText.includes('Llegaste al límite de gasto')`, 12000))
} catch (err) { check('limit script finished', false, err.stack.slice(0, 400)) }
finally { spent.stop(); summary(spent) }
