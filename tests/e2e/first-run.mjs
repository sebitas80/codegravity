// First run with no settings at all, terminal panel, Ctrl+K S, agent without a key.
import fs from 'fs'
import path from 'path'
import { launch, check, freshDir, sleep, summary } from './lib.mjs'

const app = await launch('first', 9333, null)
const { js, until, key, type, click } = app
try {
  check('welcome page', await until(`!!document.querySelector('input[type=password]')`, 15000))
  await js(`document.querySelector('input[type=text]').focus()`); await type('x')
  await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Claude (Anthropic)')).click()`); await sleep(300)
  await js(`[...document.querySelectorAll('button')].filter(b => b.textContent.includes('Google Gemini')).pop().click()`)
  check('provider can be changed', await until(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('Google Gemini'))`, 3000))
  await app.shot('shot-welcome.png')
} catch (err) { check('welcome finished', false, err.message) } finally { app.stop() }

const ws = path.normalize(freshDir('first-ws'))
for (const f of ['1.txt', '2.txt']) fs.writeFileSync(path.join(ws, f), f)
fs.writeFileSync(path.join(ws, 'PROJECT.md'), 'x')
const b = await launch('second', 9334, { username: 'test', workspacePath: ws, provider: 'claude', model: 'claude-opus-4-8', language: 'es', theme: 'light' })
try {
  await b.until(`document.body.innerText.includes('1.txt')`, 15000); await sleep(1500)
  check('a model picked by hand in an older version is respected', await b.until(`[...document.querySelectorAll('button')].some(x => /OPUS 4\\.8/i.test(x.innerText))`, 5000))
  for (const f of ['1.txt', '2.txt']) {
    await b.click(f, 'span'); await sleep(500)
    await b.js(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`); await b.type('ZZ')
  }
  await b.key('k', 'ctrl'); await b.key('s'); await sleep(500)
  check('Ctrl+K S saves every file', ['1.txt', '2.txt'].every(f => fs.readFileSync(path.join(ws, f), 'utf8') === 'ZZ' + f), ['1.txt', '2.txt'].map(f => fs.readFileSync(path.join(ws, f), 'utf8')))
  await b.js(`document.querySelector('textarea[placeholder*="/init"]').focus()`); await b.type('hola'); await b.key('Enter')
  check('no API key: says where to connect it', await b.until(`document.body.innerText.includes('Falta conectar la API')`, 4000))
  await b.js(`document.querySelector('.xterm textarea').focus()`); await b.type('echo hola-term'); await b.key('Enter')
  check('typing in the terminal panel', await b.until(`(document.querySelector('.xterm-rows')?.innerText ?? '').split('hola-term').length >= 3`, 6000), await b.js(`return (document.querySelector('.xterm-rows')?.innerText ?? 'no rows').slice(0, 300)`))
  await b.key('w', 'ctrl')
  check('Ctrl+W inside the terminal does not close the tab', await b.js(`return [...document.querySelectorAll('span')].some(s => s.textContent === '2.txt')`))
  await b.shot('shot-light.png')
} catch (err) { check('second finished', false, err.message) } finally { b.stop(); summary(b) }
