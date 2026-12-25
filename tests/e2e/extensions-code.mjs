// What extensions do with code: languages, editors of their own, tests, source controls, tasks and debuggers.
import fs from 'fs'
import path from 'path'
import { openRegistry } from './registry.mjs'
import { launch, check, freshDir, sleep, summary } from './lib.mjs'

const ws = path.normalize(freshDir('extensions-code-ws'))
fs.writeFileSync(path.join(ws, 'uno.zor'), '# nota\npalabra "texto"\notra\nfin\n')
fs.writeFileSync(path.join(ws, 'seis.dado'), '6')
fs.mkdirSync(path.join(ws, '.vscode'))
fs.writeFileSync(path.join(ws, '.vscode', 'launch.json'), '{ "configurations": [{ "type": "zorba", "request": "launch", "name": "Correr zorba", "program": "${file}" }] }')
fs.writeFileSync(path.join(ws, '.vscode', 'tasks.json'), '{ "version": "2.0.0", "tasks": [{ "label": "escrita", "type": "shell", "command": "echo tarea-escrita" }] }')

const packages = {
  'prueba.base': {
    manifest: { publisher: 'prueba', name: 'base', displayName: 'Base de prueba', version: '1.0.0', main: './main', activationEvents: [], contributes: { commands: [] } },
    files: { 'main.js': `exports.activate = () => ({ saludo: 'de la base' })` }
  },
  'prueba.zorba': {
    slow: 4000,
    manifest: {
      publisher: 'prueba', name: 'zorba', displayName: 'Lenguaje zorba', version: '1.0.0', main: './main', activationEvents: ['onLanguage:zorba'], extensionDependencies: ['prueba.base'],
      contributes: {
        languages: [{ id: 'zorba', extensions: ['.zor'], aliases: ['Zorba'], configuration: './config.json' }], grammars: [{ language: 'zorba', scopeName: 'source.zorba', path: './zorba.json' }],
        commands: [{ command: 'zorba.sub', title: 'Contar lineas' }], submenus: [{ id: 'zorba.menu', label: 'Zorba' }], menus: { 'explorer/context': [{ submenu: 'zorba.menu', when: 'resourceExtname == .zor' }], 'zorba.menu': [{ command: 'zorba.sub' }] },
        debuggers: [{ type: 'zorba', label: 'Zorba', languages: ['zorba'] }], breakpoints: [{ language: 'zorba' }], taskDefinitions: [{ type: 'zorba' }],
        customEditors: [{ viewType: 'prueba.dado', displayName: 'Dado', selector: [{ filenamePattern: '*.dado' }] }]
      }
    },
    files: {
      'config.json': '{ // con comentarios\n "comments": { "lineComment": "#" }, "brackets": [["{", "}"]] }',
      'zorba.json': JSON.stringify({ scopeName: 'source.zorba', patterns: [{ match: '#.*$', name: 'comment.line.zorba' }, { match: '"[^"]*"', name: 'string.quoted.zorba' }, { match: '\\bpalabra\\b', name: 'keyword.control.zorba' }] }),
      'main.js': `
        const vscode = require('vscode'), { Range, Position } = vscode
        exports.activate = async context => {
          const sub = d => context.subscriptions.push(d), de = 'zorba', l = vscode.languages
          vscode.window.showInformationMessage('Zorba ' + vscode.extensions.getExtension('prueba.base').exports.saludo + ' ' + vscode.window.activeTextEditor.document.languageId)
          sub(l.registerCompletionItemProvider(de, { provideCompletionItems: () => { const i = new vscode.CompletionItem('zorbear', vscode.CompletionItemKind.Function); i.insertText = new vscode.SnippetString('zorbear(\${1:algo})'); return [i] } }, '.'))
          sub(l.registerHoverProvider(de, { provideHover: (d, p) => new vscode.Hover('ayuda de ' + d.getText(d.getWordRangeAtPosition(p))) }))
          sub(l.registerDocumentFormattingEditProvider(de, { provideDocumentFormattingEdits: d => [vscode.TextEdit.replace(new Range(3, 0, 3, 3), 'FIN')] }))
          sub(l.registerCodeLensProvider({ language: de, scheme: '*' }, { provideCodeLenses: () => [new vscode.CodeLens(new Range(1, 0, 1, 1), { title: 'lente zorba', command: 'zorba.lente', arguments: [{ hola: 1 }] })] }))
          sub(vscode.commands.registerCommand('zorba.lente', a => { const canal = vscode.window.createOutputChannel('Canal zorba'); canal.clear(); canal.show(); canal.appendLine('sale en vivo'); vscode.window.showInformationMessage('lente ' + a.hola) }))
          sub(vscode.commands.registerCommand('zorba.sub', async uri => vscode.window.showInformationMessage('lineas ' + (await vscode.workspace.openTextDocument(uri)).lineCount)))
          const problemas = l.createDiagnosticCollection('zorba'); sub(problemas)
          const marca = vscode.window.createTextEditorDecorationType({ backgroundColor: 'rgb(1, 2, 3)', after: { contentText: 'al lado' } })
          const doc = vscode.window.activeTextEditor.document
          problemas.set(doc.uri, [new vscode.Diagnostic(new Range(2, 0, 2, 4), 'esto es otra', vscode.DiagnosticSeverity.Error)])
          vscode.window.activeTextEditor.setDecorations(marca, [new Range(2, 0, 2, 4)])
          sub(vscode.window.registerCustomEditorProvider('prueba.dado', { resolveCustomTextEditor(d, panel) { panel.webview.options = { enableScripts: true }; panel.webview.html = '<body>dado<script>acquireVsCodeApi().postMessage(1)</script></body>'; panel.webview.onDidReceiveMessage(() => vscode.window.showInformationMessage('dado ' + d.getText())) } }))
          const t = vscode.tests.createTestController('zorba', 'Pruebas zorba'); sub(t)
          t.items.add(t.createTestItem('a', 'prueba buena')); t.items.add(t.createTestItem('b', 'prueba mala'))
          t.createRunProfile('Correr', vscode.TestRunProfileKind.Run, r => { const run = t.createTestRun(r); t.items.forEach(i => i.id === 'a' ? run.passed(i, 5) : run.failed(i, new vscode.TestMessage('salio mal'))); run.end() }, true)
          const scm = vscode.scm.createSourceControl('zor', 'Control zorba'); sub(scm)
          scm.createResourceGroup('g', 'Cambiados').resourceStates = [{ resourceUri: doc.uri }]
          scm.acceptInputCommand = { command: 'zorba.guardar', title: 'x' }
          sub(vscode.commands.registerCommand('zorba.guardar', () => vscode.window.showInformationMessage('guardado: ' + scm.inputBox.value)))
          sub(vscode.tasks.registerTaskProvider('zorba', { provideTasks: () => [new vscode.Task({ type: 'zorba' }, vscode.TaskScope.Workspace, 'ofrecida', 'zorba', new vscode.ShellExecution('echo tarea-ofrecida'))], resolveTask: x => x }))
          sub(vscode.debug.registerDebugAdapterDescriptorFactory('zorba', { createDebugAdapterDescriptor: () => new vscode.DebugAdapterInlineImplementation(new Falso()) }))
          class Falso {
            constructor() { this.e = new vscode.EventEmitter(); this.onDidSendMessage = this.e.event; this.linea = 0 }
            evento(event, body = {}) { this.e.fire({ type: 'event', event, body }) }
            dispose() {}
            handleMessage(m) {
              const r = body => this.e.fire({ type: 'response', request_seq: m.seq, success: true, command: m.command, body })
              const a = m.arguments ?? {}
              if (m.command === 'initialize') { r({ supportsConfigurationDoneRequest: true }); this.evento('initialized') }
              else if (m.command === 'launch') { this.programa = a.program; r() }
              else if (m.command === 'setBreakpoints') { this.linea = a.breakpoints?.[0]?.line ?? this.linea; r({ breakpoints: a.breakpoints.map(b => ({ verified: true, line: b.line })) }) }
              else if (m.command === 'configurationDone') { r(); this.evento('output', { output: 'arranco zorba\\n', category: 'stdout' }); if (this.linea) this.evento('stopped', { reason: 'breakpoint', threadId: 1 }) }
              else if (m.command === 'threads') r({ threads: [{ id: 1, name: 'principal' }] })
              else if (m.command === 'stackTrace') r({ stackFrames: [{ id: 5, name: 'funcion_zorba', line: this.linea, column: 1, source: { path: this.programa } }] })
              else if (m.command === 'scopes') r({ scopes: [{ name: 'Locales', variablesReference: 1 }] })
              else if (m.command === 'variables') r({ variables: [{ name: 'cuenta', value: '42', variablesReference: 0 }] })
              else if (m.command === 'evaluate') r({ result: 'vale ' + a.expression, variablesReference: 0 })
              else if (m.command === 'next') { this.linea++; r(); this.evento('stopped', { reason: 'step', threadId: 1 }) }
              else { r(); if (m.command === 'disconnect' || m.command === 'terminate') this.evento('terminated') }
            }
          }
        }`
    }
  }
}
const registry = await openRegistry(packages)
const app = await launch('extensions-code', 9347, { username: 'test', workspacePath: ws, provider: 'groq', model: 'x', language: 'en', theme: 'dark' })
const { js, until, click, key, type } = app
const has = value => `document.body.innerText.includes(${JSON.stringify(value)})`
const button = title => js(`document.querySelector('button[title="${title}"]').click()`)
const installed = id => fs.existsSync(path.join(app.cfg, 'extensions', id, 'main.js'))
/** Where the word is on the screen, for the mouse. */
const place = (text, sel = '.monaco-editor .view-line span span') => until(`(() => { const e = [...document.querySelectorAll('${sel}')].find(e => e.textContent.includes(${JSON.stringify(text)})); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + 6, y: r.y + r.height / 2, color: getComputedStyle(e).color, right: r.right } })()`, 6000)
try {
  await until(has('uno.zor'), 15000)
  await button('Extensions')
  await click('All', 'button')
  await until(has('Lenguaje zorba'), 8000)
  await js(`[...document.querySelectorAll('button[title="Install"]')].find(b => b.parentElement.innerText.includes('Lenguaje zorba')).click()`)
  await button('Source Control')
  check('the question shows in whatever panel is open, with what else it installs', !!await until(`${has('runs its own code')} && ${has('It also installs: Base de prueba')}`, 8000))
  await click('Install', 'button')
  check('the download goes on from another panel, and the bottom bar shows it', !!await until(`[...document.querySelectorAll('button[title="Extensions"]')].some(b => /Lenguaje zorba.*%/s.test(b.innerText))`, 5000) && !installed('prueba.zorba'))
  await button('Explorer'); await sleep(300); await button('Extensions')
  check('and the panel still knows about it on coming back', await js(`return [...document.querySelectorAll('[data-panel=extensions], .group, div')].some(e => /Lenguaje zorba/.test(e.innerText) && /%/.test(e.innerText))`))
  await button('Source Control')
  for (let i = 0; i < 60 && !installed('prueba.zorba'); i++) await sleep(150)
  check('it ends installed, together with the one it needs', installed('prueba.zorba') && installed('prueba.base'))

  await button('Explorer')
  await click('uno.zor', 'span')
  check('it starts with a file of its language, after the one it depends on', !!await until(has('Zorba de la base zorba'), 15000))
  const comment = await place('nota'), word = await place('palabra'), text = await place('"texto"')
  check('its grammar paints the code', comment?.color === 'rgb(106, 153, 85)' && word?.color === 'rgb(197, 134, 192)' && text?.color === 'rgb(206, 145, 120)', [comment?.color, word?.color, text?.color].join(' '))
  check('it decorates it and marks problems', !!await until(`[...document.querySelectorAll('.monaco-editor .view-overlays div')].some(e => getComputedStyle(e).backgroundColor === 'rgb(1, 2, 3)') && document.querySelector('.monaco-editor .squiggly-error') && [...document.querySelectorAll('.monaco-editor .view-line span')].some(e => getComputedStyle(e, '::after').content === '"al lado"')`, 5000))
  await until(has('lente zorba'), 5000)
  await click('lente zorba', 'a')
  check('its links over the code run commands', !!await until(has('lente 1'), 4000))
  check('and what it prints is seen as it comes', !!await until(`document.querySelector('[data-panel=output]')?.innerText.includes('sale en vivo') && ${has('Canal zorba')}`, 3000))
  const at = await place('otra')
  await app.clickAt(at.right + 200, at.y); await key('End'); await key('Enter'); await type('zorb'); await key(' ', 'ctrl')
  await until(`document.querySelector('.suggest-widget.visible')?.innerText.includes('zorbear')`, 6000)
  await sleep(300); await key('Enter')
  check('it completes code', !!await until(`document.querySelector('.monaco-editor .view-lines').innerText.replace(/\\u00a0/g, ' ').includes('zorbear(algo)')`, 4000))
  await key('Escape'); await key('z', 'ctrl'); await key('z', 'ctrl'); await key('z', 'ctrl')
  await key('f', 'shift,alt')
  check('and formats it', !!await until(`document.querySelector('.monaco-editor .view-lines').innerText.includes('FIN')`, 5000))
  await key('Home'); await key('/', 'ctrl')
  check('its language knows how to comment', !!await until(`(document.querySelector('.monaco-editor .view-lines').innerText.match(/#/g) ?? []).length === 2`, 3000))
  await key('/', 'ctrl')

  const file = await until(`(() => { const e = [...document.querySelectorAll('span')].find(e => e.textContent === 'uno.zor' && e.getClientRects().length); const r = e.getBoundingClientRect(); return { x: r.x + 4, y: r.y + 4 } })()`)
  await app.clickAt(file.x, file.y, 'right')
  await click('Zorba: Contar lineas', 'button,div,span')
  check("menus inside the explorer's menu work", !!await until(/** the file ends with a line break */ `/lineas \\d/.test(document.body.innerText)`, 4000))

  await click('seis.dado', 'span')
  check('files with an editor of their own open in it', !!await until(has('dado 6'), 8000))
  await click('uno.zor', 'span')

  await button('Tests')
  await until(has('prueba buena'), 5000)
  await button('Run all: Correr')
  check('its tests run and say how they went', !!await until(`${has('salio mal')} && ${has('5 ms')}`, 5000))
  await button('Source Control')
  check('its source control is below Git', await js(`return ${has('CONTROL ZORBA')} && ${has('CAMBIADOS (1)')}`))
  await js(`document.querySelector('[data-scm=zor] input').focus()`); await type('mi mensaje'); await key('Enter', 'ctrl')
  check('and gets the message', !!await until(has('guardado: mi mensaje'), 4000))

  await key('p', 'ctrl,shift'); await until(`!!document.querySelector('[role=listbox]')`, 5000)
  await type('run a task'); await sleep(200); await key('Enter')
  check('tasks written in the project and offered by extensions', !!await until(`${has('escrita')} && ${has('ofrecida')}`, 8000))
  await type('ofrecida'); await sleep(200); await key('Enter')
  check('run in a terminal', !!await until(`[...document.querySelectorAll('.xterm-rows')].some(r => r.innerText.includes('tarea-ofrecida'))`, 10000))

  await button('Run and debug')
  await click('uno.zor', 'span')
  const line = await place('palabra'), margin = await until(`document.querySelector('.monaco-editor .glyph-margin')?.getBoundingClientRect().x`)
  await app.clickAt(margin + 9, line.y)
  check('a click beside a line sets a breakpoint', !!await until(`document.querySelector('.debug-point') && ${has('uno.zor:2')}`, 4000))
  await key('F5')
  check('debugging stops there and shows the variables', !!await until(`${has('funcion_zorba')} && ${has('cuenta: 42')} && document.querySelector('.debug-line')`, 10000))
  check('with what the program prints', await js(`return ${has('arranco zorba')}`))
  await js(`document.querySelector('[data-panel=debug-console] input').focus()`); await type('cuenta + 1'); await key('Enter')
  check('and a console to try expressions', !!await until(has('vale cuenta + 1'), 4000))
  await key('F10')
  check('it goes on step by step', !!await until(has('uno.zor:3'), 4000))
  await key('F5', 'shift')
  check('and stops when asked', !!await until(`!${has('funcion_zorba')} && !document.querySelector('.debug-line')`, 5000))
} catch (err) { check('the tests ran to the end', false, err.stack); app.shot('extensions-code.png') }
await sleep(200)
app.stop()
registry.close()
summary(app)
