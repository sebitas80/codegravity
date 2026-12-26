// Language servers, and the themes and snippets that extensions bring.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import JSZip from 'jszip'
import { launch, check, freshDir, sleep, summary, RUN } from './lib.mjs'

const ws = path.normalize(freshDir('languages-ws')), bin = path.normalize(freshDir('languages-bin'))
const file = name => path.join(ws, name)
fs.writeFileSync(file('uno.py'), 'nombre = 1\nprint(nombre, otro)\n')
fs.writeFileSync(file('dos.py'), 'x = nombre\n')
fs.writeFileSync(file('otro.py'), 'a = 1\nb = 2\ndef otro(): pass\n')
fs.writeFileSync(file('main.go'), 'package main\n')
fs.writeFileSync(path.join(bin, 'pyright-langserver.cmd'), `@node "${fileURLToPath(new URL('fake-language-server.mjs', import.meta.url))}" %*\r\n`)
process.env.PATH = bin + path.delimiter + process.env.PATH

const zip = new JSZip()
zip.file('extension/package.json', JSON.stringify({
  publisher: 'prueba', name: 'tema', displayName: '%titulo%', version: '1.2.3', main: './main.js',
  contributes: {
    themes: [{ label: 'Noche', uiTheme: 'vs-dark', path: './themes/noche.json' }, { label: 'Día', uiTheme: 'vs', path: './themes/dia.json' }],
    snippets: [{ language: 'python', path: './snippets.json' }]
  }
}))
zip.file('extension/package.nls.json', JSON.stringify({ titulo: 'Tema de prueba' }))
zip.file('extension/main.js', 'throw 1')
zip.file('extension/themes/base.json', '{ "colors": { "editor.foreground": "#ffeedd" } }')
zip.file('extension/themes/noche.json', `{
  // los temas llevan comentarios, y URLs que no lo son: "https://x"
  "include": "./base.json",
  "colors": { "editor.background": "#102030", "terminal.background": "#112233", "roto": "no-es-un-color", },
  "tokenColors": [{ "scope": ["keyword", "x"], "settings": { "foreground": "#ff0099" } }, /* el último gana */ { "scope": "string", "settings": { "foreground": "#00ff99" } },]
}`)
zip.file('extension/themes/dia.json', '{ "colors": { "editor.background": "#fff", "editor.foreground": "#222" }, "tokenColors": [{ "scope": "keyword", "settings": { "foreground": "#00f", "fontStyle": "bold" } }] }')
zip.file('extension/snippets.json', JSON.stringify({ Bucle: { prefix: 'buclex', body: ['for ${1:i} in range(${2:3}):', '\t$0'], description: 'un bucle' } }))
const vsix = path.join(bin, 'tema.vsix')
fs.writeFileSync(vsix, await zip.generateAsync({ type: 'nodebuffer' }))

const app = await launch('languages', 9345, { username: 'test', workspacePath: ws, provider: 'groq', model: 'x', language: 'en', theme: 'dark' })
const { js, until, click, key, type } = app
const text = value => `document.body.innerText.includes(${JSON.stringify(value)})`
const code = () => js(`return [...document.querySelectorAll('.view-lines .view-line')].sort((a, b) => a.offsetTop - b.offsetTop).map(l => l.textContent.replace(/\\u00a0/g, ' ')).join('\\n')`)
/** Puts the caret in the editor, from the start of the file. */
const goTo = async (line, column) => { await js(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`); await key('Home', 'ctrl'); for (let i = 1; i < line; i++) await key('ArrowDown'); for (let i = 1; i < column; i++) await key('ArrowRight') }
try {
  await until(text('uno.py'), 15000)
  await click('dos.py', 'span'); await sleep(700); await click('uno.py', 'span')
  check('the server starts with the first file', !!await until(`!!document.querySelector('button[title="Language support is on"]')`, 15000))
  await sleep(400)
  await goTo(1, 1); await type('bad\n')
  check('errors appear while typing', !!await until(`!!document.querySelector('.squiggly-error')`, 5000))
  await key('z', 'ctrl'); await key('z', 'ctrl')
  check('and leave when fixed', !!await until(`!document.querySelector('.squiggly-error')`, 5000))

  await goTo(1, 3); await key('F2')
  await until(`!!document.querySelector('.rename-box input')`, 5000)
  await js(`document.querySelector('.rename-box input').select()`); await type('cambiado'); await key('Enter')
  await until(`document.querySelector('.view-lines').textContent.includes('cambiado')`, 5000)
  check('rename changes the open file', (await code()).startsWith('cambiado = 1\nprint(cambiado, otro)'), await code())
  check('and files that are not open', !!await until(`(await window.codegravity.fsReadFile(${JSON.stringify(file('otro.py'))})).content.startsWith('# cambiado')`, 5000))
  await click('dos.py', 'span'); await sleep(700)
  check('and the ones in other tabs', (await code()).startsWith('x = cambiado'), await code())
  await click('uno.py', 'span'); await sleep(500)

  await goTo(3, 1); await type('suger')
  check('suggestions come from the server', !!await until(`!!document.querySelector('.suggest-widget.visible') && ${text('sugerencia_del_servidor')}`, 6000))
  await key('Escape'); await goTo(3, 1); await key('End', 'shift'); await key('Backspace')
  await key('f', 'alt shift')
  check('format document', !!await until(`document.querySelector('.view-lines').textContent.includes('formateado')`, 5000))

  await sleep(500) // the editor puts the caret back after it formats
  await goTo(3, 17); await key('F12')
  check('go to a definition in a file that was closed', !!await until(`document.querySelector('.view-lines').textContent.replace(/\\u00a0/g, ' ').includes('def otro')`, 6000), await code())
  await app.shot(path.join(RUN, 'shot-lsp.png'))

  await click('main.go', 'span')
  check('a missing server is offered', !!await until(`!!document.querySelector('button[title^="Language support isn"]')`, 6000))
  await js(`document.querySelector('button[title^="Language support isn"]').click()`)
  check('with the command that installs it', !!await until(text('go install golang.org/x/tools/gopls'), 3000))
  await app.shot(path.join(RUN, 'shot-lsp-missing.png'))
  await click('Cancel', 'button')

  const res = await js(`return window.codegravity.extInstallFile(${JSON.stringify(vsix)}, false, () => {})`)
  check('install a .vsix', res.success && res.id === 'prueba.tema', res)
  const folder = path.join(app.cfg, 'extensions', 'prueba.tema')
  check('its code is left out', fs.existsSync(path.join(folder, 'themes', 'noche.json')) && !fs.existsSync(path.join(folder, 'main.js')))
  check('files outside of it cannot be read', !(await js(`return window.codegravity.extRead('prueba.tema', '../../config.json')`)).success)
  await js(`location.reload()`); await sleep(1500); await until(text('uno.py'), 15000)
  await click('uno.py', 'span'); await sleep(1200)
  await js(`[...document.querySelectorAll('button')].find(b => b.title.startsWith('Extensions')).click()`)
  check('the panel shows it, with its translated name', !!await until(`${text('Tema de prueba')} && ${text('Noche')}`, 5000))
  await click('Día', 'span')
  check('short colours are understood', !!await until(`getComputedStyle(document.querySelector('.monaco-editor')).backgroundColor === 'rgb(255, 255, 255)'`, 5000))
  await click('Noche', 'span')
  const background = selector => js(`return getComputedStyle(document.querySelector('${selector}')).backgroundColor`)
  await sleep(700)
  check('a theme colours the window', await background('body') === 'rgb(16, 32, 48)', await background('body'))
  check('and the editor', await background('.monaco-editor') === 'rgb(16, 32, 48)', await background('.monaco-editor'))
  await app.shot(path.join(RUN, 'shot-theme.png'))
  check('and is remembered', JSON.parse(fs.readFileSync(path.join(app.cfg, 'config.json'))).extensionTheme === 'prueba.tema|./themes/noche.json')
  await js(`location.reload()`); await sleep(1500); await until(text('uno.py'), 15000)
  check('also after opening the app again', !!await until(`getComputedStyle(document.body).backgroundColor === 'rgb(16, 32, 48)'`, 5000))
  await click('uno.py', 'span'); await sleep(1200)
  await goTo(3, 1); await type('bucle')
  check('snippets are suggested', !!await until(`!!document.querySelector('.suggest-widget.visible') && ${text('buclex')}`, 6000))
  await key('Escape')
  await js(`[...document.querySelectorAll('button')].find(b => b.title.startsWith('Extensions')).click()`)
  await until(text('Tema de prueba'), 5000)
  await js(`document.querySelector('button[title="Uninstall"]').click()`)
  const usual = await until(`getComputedStyle(document.body).backgroundColor === 'rgb(30, 30, 30)' && !document.querySelector('button[title="Uninstall"]')`, 5000)
  check('uninstalling goes back to the usual theme', !!usual && !fs.existsSync(folder))
  check('no errors in the console', app.errors.length === 0, app.errors.slice(0, 5))
} catch (err) { check('script finished', false, err.stack); await app.shot(path.join(RUN, 'shot-fail-languages.png')).catch(() => {}) }
finally { app.stop() }
summary(app)
