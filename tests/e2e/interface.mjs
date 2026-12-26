import fs from 'fs'
import path from 'path'
import { EXE, launch, check, freshDir, sleep, summary } from './lib.mjs'

const ws = path.normalize(freshDir('ui-ws'))
fs.writeFileSync(path.join(ws, 'a.ts'), 'const x = 1\n')
fs.writeFileSync(path.join(ws, 'b.ts'), 'const x = 2\n')
fs.writeFileSync(path.join(ws, 'latin.txt'), Buffer.from([0x61, 0xf1, 0x6f])) // "año" in Windows-1252
fs.mkdirSync(path.join(ws, 'sub')); fs.writeFileSync(path.join(ws, 'sub', 'deep.txt'), 'deep')
// Minimal valid one-page PDF
const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', '<</Length 44>>stream\nBT /F1 24 Tf 20 100 Td (Hola PDF 123) Tj ET\nendstream', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
let pdf = '%PDF-1.4\n'; const off = []
objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj${o}endobj\n` })
const xref = pdf.length
pdf += `xref\n0 6\n0000000000 65535 f \n${off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
fs.writeFileSync(path.join(ws, 'doc.pdf'), pdf, 'latin1')

const app = await launch('ui', 9331, { username: 'test', nickname: '', workspacePath: ws, provider: 'claude', model: 'claude-opus-5-5', theme: 'dark', language: 'es', paidTier: {}, modelStatus: {} })
const { js, until, key, type, click } = app
const editorText = `document.querySelector('.monaco-editor .view-lines')?.innerText.replace(/\\u00a0/g,' ')`
// The settings on disk, once they are as expected or after five seconds.
const settings = async ready => { for (let i = 0; ; i++) { const c = JSON.parse(fs.readFileSync(path.join(app.cfg, 'config.json'))); if (ready(c) || i > 50) return c; await sleep(100) } }
try {
  check('app opens on the editor', await until(`document.body.innerText.includes('a.ts')`, 15000))
  // Byte 92 of the PE header: 2 is a program with windows, 3 one that opens a console.
  const exe = fs.readFileSync(EXE)
  check('opens no console', exe.readUInt16LE(exe.readUInt32LE(60) + 92) === 2)
  const buttons = () => js(`return [...document.querySelectorAll('[data-window]')].map(b => b.dataset.window + ':' + b.title).join()`)
  check('the window has the buttons of Windows', await buttons() === 'minimize:Minimizar,maximize:Maximizar,close:Cerrar', await buttons())
  await js(`document.querySelector('[data-window=maximize]').click()`)
  check('maximizes', await until(`!!document.querySelector('[data-window=restore]') && innerWidth >= screen.availWidth - 2`, 5000))
  await app.shot('shot-maximized.png')
  await js(`document.querySelector('[data-window=restore]').click()`)
  check('and goes back to its size', await until(`!!document.querySelector('[data-window=maximize]') && innerWidth < screen.availWidth`, 5000))
  await sleep(1500)

  // --- models, no API key ---
  const picker = await until(`[...document.querySelectorAll('button')].map(b => b.innerText).find(t => /OPUS/i.test(t))`, 15000)
  check('model saved by an older version moves to Opus 5.6', /5\.6/.test(picker ?? ''), picker)
  check('and is persisted', (await settings(c => c.model === 'claude-opus-5-6')).model === 'claude-opus-5-6')
  await js(`[...document.querySelectorAll('button')].find(b => /OPUS/i.test(b.innerText)).click()`)
  const list = await until(`(() => { const l = [...document.querySelectorAll('.max-h-72 button')].map(b => b.innerText.trim()); return l.length > 3 && l })()`)
  check('list is newest first', list?.[0] === 'Claude Opus 5.6', (list ?? []).slice(0, 5))
  await app.shot('shot-models.png')
  await js(`[...document.querySelectorAll('.max-h-72 button')].find(b => b.innerText.trim() === 'Claude Sonnet 5.6').click()`)
  const saved = await settings(c => c.modelAuto === false)
  check('a hand-picked model is remembered as such', saved.model === 'claude-sonnet-5-6' && saved.modelAuto === false, [saved.model, saved.modelAuto])

  // --- editor: one undo history per file ---
  await click('a.ts', 'span'); await until(`(${editorText})?.includes('x = 1')`)
  await js(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`)
  await type('AAA')
  check('typing marks the tab dirty', await until(`!!document.querySelector('.rounded-full.bg-current')`))
  await click('b.ts', 'span'); await until(`(${editorText})?.includes('x = 2')`)
  await js(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`)
  await key('z', 'ctrl'); await key('z', 'ctrl')
  check('Ctrl+Z in b.ts does not bring in a.ts', (await js(`return ${editorText}`)).includes('x = 2'), await js(`return ${editorText}`))
  await sleep(1500)
  check('no false "redeclared" errors between files', !(await js(`return !!document.querySelector('.monaco-editor .squiggly-error')`)))

  // --- shortcuts ---
  await key('PageUp', 'ctrl')
  check('Ctrl+PageUp switches tab', await until(`(${editorText})?.includes('AAA')`, 3000))
  await key('w', 'ctrl')
  check('Ctrl+W asks about unsaved changes', await until(`document.body.innerText.includes('guardar los cambios antes de cerrar')`, 3000))
  await click('Cancelar', 'button')
  check('app still running after Ctrl+W', !app.isExited())
  await js(`window.codegravity.closeWindow()`)
  check('closing the window asks too', await until(`document.body.innerText.includes('guardar los cambios antes de cerrar')`, 3000) && !app.isExited())
  await app.shot('shot-close.png')
  await click('Cancelar', 'button')
  await js(`document.querySelector('.monaco-editor textarea, .monaco-editor .native-edit-context').focus()`)
  await key('s', 'ctrl')
  await sleep(400)
  check('Ctrl+S saves', fs.readFileSync(path.join(ws, 'a.ts'), 'utf8').includes('AAA'))
  await key('n', 'ctrl')
  check('Ctrl+N asks for a name, translated', await until(`document.body.innerText.includes('Nuevo archivo') && !!document.querySelector('input[placeholder="index.ts"]')`, 3000))
  await type('nueva/carpeta/uno.ts'); await key('Enter')
  await sleep(500)
  check('new file in new folders', fs.existsSync(path.join(ws, 'nueva', 'carpeta', 'uno.ts')))
  await key('n', 'ctrl'); await sleep(200); await type('a.ts'); await key('Enter')
  check('a failed creation is reported', await until(`document.body.innerText.includes('No se pudo completar la operación')`, 3000))
  await click('Aceptar', 'button')
  await key('l', 'ctrl')
  check('Ctrl+L splits from inside the editor', await until(`document.querySelectorAll('.monaco-editor').length >= 2`, 4000))
  await key('w', 'ctrl')
  check('closing the split pane tab closes the pane', await until(`document.body.innerText.length && document.querySelectorAll('.monaco-editor').length <= 1`, 4000))

  await js('window.__alive = true'); await key('r', 'ctrl'); await key('F5'); await sleep(700)
  check('Ctrl+R and F5 never reload the app', await js('return window.__alive === true'))
  await js("window.open('javascript:void 0')").catch(() => {}); await js("location.href = 'file:///C:/Windows/win.ini'").catch(() => {}); await sleep(700)
  check('the window cannot be taken to another page', await js('return window.__alive === true'))

  // --- encodings and previews ---
  await click('latin.txt', 'span')
  check('Windows-1252 text is readable', await until(`(${editorText})?.includes('año')`, 4000), await js(`return ${editorText}`))
  await click('doc.pdf', 'span')
  const ink = await until(`(() => { const c = document.querySelector('canvas.shadow-lg'); if (!c) return null; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 3] > 200) n++; return n > 50 && n })()`, 12000)
  check('PDF is rendered with text', !!ink, String(ink))
  await app.shot('shot-pdf.png')

  // --- explorer keeps its state ---
  await click('sub', 'span'); await until(`document.body.innerText.includes('deep.txt')`)
  const toggle = `[...document.querySelectorAll('button')].find(b => /^Explorador/.test(b.title) || /^Explorador/.test(b.getAttribute('aria-label') ?? ''))`
  if (await js(`return !!(${toggle})`)) {
    await js(`(${toggle}).click()`); await sleep(300); await js(`(${toggle}).click()`)
    check('folders stay expanded after hiding the panel', await until(`document.body.innerText.includes('deep.txt')`, 3000))
  } else check('explorer toggle found', false)

  // --- clean exit ---
  await js(`window.codegravity.closeWindow()`)
  for (let i = 0; i < 40 && !app.isExited(); i++) await sleep(100)
  check('closes without asking when everything is saved', app.isExited())
} catch (err) { check('script finished', false, err.message); await app.shot('shot-fail.png').catch(() => {}) }
finally { app.stop(); summary(app) }
