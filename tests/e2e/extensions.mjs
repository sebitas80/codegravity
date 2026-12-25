// Extensions that run code, and icon themes, from a registry made here.
import fs from 'fs'
import http from 'http'
import path from 'path'
import JSZip from 'jszip'
import { launch, check, freshDir, sleep, summary } from './lib.mjs'

const ws = path.normalize(freshDir('extensions-ws'))
fs.mkdirSync(path.join(ws, 'carpeta'))
fs.writeFileSync(path.join(ws, 'hola.txt'), 'hola\nmundo\n')

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>'
const packages = {
  'prueba.panel': {
    manifest: {
      publisher: 'prueba', name: 'panel', displayName: 'Panel de prueba', version: '1.0.0', main: './main', activationEvents: ['onStartupFinished'],
      contributes: {
        viewsContainers: { activitybar: [{ id: 'izq', title: 'Prueba izquierda', icon: 'i.svg' }], secondarySidebar: [{ id: 'der', title: 'Prueba derecha', icon: 'i.svg', when: '!prueba.sinDerecha' }], panel: [{ id: 'abajo', title: 'Prueba abajo', icon: '$(window)' }] },
        views: { izq: [{ id: 'prueba.arbol', name: 'Lista' }], der: [{ type: 'webview', id: 'prueba.web', name: 'Web' }], abajo: [{ type: 'webview', id: 'prueba.nunca', name: 'Nunca', when: 'config.prueba.mostrar == si' }] },
        commands: [{ command: 'prueba.saludar', title: 'Saludar', category: 'Prueba' }, { command: 'prueba.oculto', title: 'Oculto', category: 'Prueba' }],
        menus: { commandPalette: [{ command: 'prueba.oculto', when: 'false' }] },
        keybindings: [{ command: 'prueba.tecla', key: 'ctrl+alt+j', args: 'tecla', when: 'prueba.lista && isWindows' }],
        configuration: { properties: { 'prueba.nombre': { type: 'string', default: 'defecto' }, 'prueba.mostrar': { type: 'string', default: 'no' } } }
      }
    },
    files: {
      'i.svg': SVG, 'pagina.js': `
        const vscode = acquireVsCodeApi()
        addEventListener('message', e => { if (e.data.eco) vscode.postMessage({ vuelta: e.data.eco.toUpperCase(), bytes: e.data.bytes, estado: vscode.getState(), clase: document.body.className, color: getComputedStyle(document.body).getPropertyValue('--vscode-editor-background') }) })
        vscode.setState({ guardado: 7 })
        vscode.postMessage({ lista: true, bytes: new Uint8Array([1, 2, 255]) })`,
      'main.js': `
        const vscode = require('vscode'), path = require('path')
        exports.activate = async context => {
          const canal = vscode.window.createOutputChannel('Prueba'), eventos = []
          const c = (id, f) => context.subscriptions.push(vscode.commands.registerCommand(id, f))
          c('prueba.saludar', async () => {
            const quien = await vscode.window.showQuickPick(['Ana', { label: 'Beto', detail: 'el segundo' }].map(x => x.label ? x : { label: x }), { placeHolder: 'quien' })
            const boton = await vscode.window.showInformationMessage('Hola ' + quien.label + ' ' + vscode.workspace.getConfiguration('prueba').get('nombre'), 'Bien', 'Mal')
            await vscode.window.showWarningMessage('Boton ' + boton)
          })
          c('prueba.tecla', async arg => {
            const doc = vscode.window.activeTextEditor.document
            const edit = new vscode.WorkspaceEdit()
            edit.replace(doc.uri, new vscode.Range(1, 0, 1, 5), arg + ' ' + doc.lineAt(1).text)
            await vscode.workspace.applyEdit(edit)
            await doc.save()
            await vscode.commands.executeCommand('vscode.diff', vscode.Uri.parse('memoria:/viejo.txt'), doc.uri, 'Cambios de prueba')
          })
          context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('memoria', { provideTextDocumentContent: () => 'antes' }))
          const estado = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left)
          Object.assign(estado, { text: '$(check) Estado de prueba', command: 'prueba.terminal' }); estado.show()
          c('prueba.terminal', () => { const t = vscode.window.createTerminal({ name: 'Terminal de prueba', env: { MI_VARIABLE: 'variable-ok' } }); t.show(); t.sendText('echo [%MI_VARIABLE%]') })
          vscode.window.createTreeView('prueba.arbol', { treeDataProvider: { getChildren: e => e ? ['nieto'] : ['hijo'], getTreeItem: e => new vscode.TreeItem('rama ' + e, e === 'hijo' ? 1 : 0) } })
          vscode.window.registerWebviewViewProvider('prueba.web', { resolveWebviewView(view) {
            view.webview.options = { enableScripts: true }
            view.webview.onDidReceiveMessage(m => {
              if (m.lista) { vscode.window.showInformationMessage('Pagina lista ' + (m.bytes instanceof Uint8Array) + m.bytes[2]); view.webview.postMessage({ eco: 'hola', bytes: new Uint8Array([9]).buffer }) }
              if (m.vuelta) vscode.window.showInformationMessage('Eco ' + m.vuelta + ' ' + m.estado.guardado + ' ' + (m.bytes instanceof ArrayBuffer) + ' ' + m.clase + ' ' + !!m.color)
            })
            view.webview.html = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \\'none\\'; script-src ' + view.webview.cspSource + '"></head><body><script src="' + view.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'pagina.js')) + '"></script></body></html>'
          } })
          await context.secrets.store('clave', 'secreto-ñ')
          await context.globalState.update('secreto', await context.secrets.get('clave') === 'secreto-ñ')
          await vscode.commands.executeCommand('setContext', 'prueba.lista', true)
        }`
    }
  },
  'prueba.iconos': {
    manifest: { publisher: 'prueba', name: 'iconos', displayName: 'Iconos de prueba', version: '1.0.0', contributes: { iconThemes: [{ id: 'x', label: 'Mis iconos', path: './t/iconos.json' }] } },
    files: { 't/iconos.json': '{ "iconDefinitions": { "a": { "iconPath": "../txt.svg" }, "c": { "iconPath": "../dir.svg" } }, "folder": "c", "fileExtensions": { "TXT": "a" } }', 'txt.svg': SVG, 'dir.svg': SVG.replace('M0', 'M1') }
  },
  'prueba.nada': { manifest: { publisher: 'prueba', name: 'nada', displayName: 'Tema que no sirve', version: '1.0.0', contributes: { productIconThemes: [{ id: 'p' }] } }, files: {} }
}
const vsix = {}
for (const [id, { manifest, files }] of Object.entries(packages)) {
  const zip = new JSZip()
  zip.file('extension/package.json', JSON.stringify(manifest))
  for (const [name, text] of Object.entries(files)) zip.file('extension/' + name, text)
  vsix[id] = await zip.generateAsync({ type: 'nodebuffer' })
}
const registry = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${registry.address().port}`, { pathname, searchParams } = new URL(req.url, base)
  const json = value => res.end(JSON.stringify(value))
  const entry = id => { const [namespace, name] = id.split('.'), m = packages[id].manifest; return { namespace, name, displayName: m.displayName, version: m.version, downloadCount: 5, url: `${base}/${namespace}/${name}`, files: { download: `${base}/vsix/${id}`, manifest: `${base}/${namespace}/${name}/1.0.0/file/package.json` } } }
  if (pathname === '/-/search') return json({ extensions: Object.keys(packages).filter(id => searchParams.get('category') !== 'Themes' || id !== 'prueba.panel').map(entry) })
  const [, a, b, , , last] = pathname.split('/')
  if (a === 'vsix') { res.setHeader('content-length', vsix[b].length); return res.end(vsix[b]) }
  if (!packages[`${a}.${b}`]) { res.statusCode = 404; return res.end() }
  json(last === 'package.json' ? packages[`${a}.${b}`].manifest : entry(`${a}.${b}`))
})
await new Promise(done => registry.listen(0, '127.0.0.1', done))
process.env.CODEGRAVITY_REGISTRY = `http://127.0.0.1:${registry.address().port}`

const app = await launch('extensions', 9346, { username: 'test', workspacePath: ws, provider: 'groq', model: 'x', language: 'en', theme: 'dark' })
const { js, until, click, key, type } = app
const has = value => `document.body.innerText.includes(${JSON.stringify(value)})`
const installButton = name => js(`[...document.querySelectorAll('button[title="Install"]')].find(b => b.parentElement.innerText.includes(${JSON.stringify(name)})).click()`)
const folder = id => path.join(app.cfg, 'extensions', id)
try {
  await until(has('hola.txt'), 15000)
  await js(`document.querySelector('button[title="Extensions"]').click()`)
  await click('Themes', 'button')
  check('a theme that brings nothing usable is not offered', !!await until(has('Iconos de prueba'), 8000) && !await js(`return ${has('Tema que no sirve')}`))
  await installButton('Iconos de prueba')
  check('an icon theme is installed', !!await until(has('Mis iconos (icons)'), 8000) && !await js(`return ${has('nothing that can be used')}`))
  await click('Mis iconos (icons)', 'button')
  await js(`document.querySelector('button[title="Explorer"]').click()`)
  check('and gives files and folders their icons', !!await until(`[...document.querySelectorAll('img[src^="data:image/svg+xml"]')].length === 2`, 5000))

  await js(`document.querySelector('button[title="Extensions"]').click()`)
  await click('All', 'button')
  await until(has('Panel de prueba'), 8000)
  await installButton('Panel de prueba')
  check('one with code asks first', !!await until(has('runs its own code'), 8000) && !fs.existsSync(folder('prueba.panel')))
  await click('Cancel', 'button'); await sleep(200)
  check('and cancelling installs nothing', !fs.existsSync(folder('prueba.panel')))
  await installButton('Panel de prueba'); await until(has('runs its own code'), 5000)
  await click('Install', 'button')
  check('accepting installs and starts it', !!await until(has('Running'), 15000) && fs.existsSync(path.join(folder('prueba.panel'), 'main.js')))
  check('it adds its item to the status bar', !!await until(has('Estado de prueba'), 5000))
  check('and a panel at each side, by their conditions', await js(`return !!document.querySelector('button[title="Prueba izquierda"]') && ${has('Prueba derecha')} && !${has('Prueba abajo')}`))

  await js(`document.querySelector('button[title="Prueba izquierda"]').click()`)
  await click('rama hijo', 'span')
  check('its lists open', !!await until(has('rama nieto'), 5000))
  await click('Prueba derecha', 'button')
  check('its page runs and sends bytes', !!await until(has('Pagina lista true255'), 8000))
  check('and receives them, with its state and the colours', !!await until(has('Eco HOLA 7 true vscode-dark true'), 5000))

  await js(`document.querySelector('button[title="Explorer"]').click()`)
  await click('hola.txt', 'span')
  await until(`!!document.querySelector('.monaco-editor .view-lines')`, 15000)
  await sleep(600)
  await key('p', 'ctrl,shift')
  await until(`!!document.querySelector('[role=listbox]')`, 5000)
  await type('prueba:'); await sleep(200)
  check('the palette has its commands, but not the hidden ones', await js(`return ${has('Prueba: Saludar')} && !${has('Prueba: Oculto')}`))
  await key('Enter')
  await until(has('Beto'), 5000); await type('beto'); await key('Enter')
  check('lists, settings and messages with buttons', !!await until(has('Hola Beto defecto'), 5000))
  await click('Mal', 'button')
  check('the button pressed gets back', !!await until(has('Boton Mal'), 5000))

  await key('j', 'ctrl,alt')
  check('its shortcut edits and saves the open file', !!await until(`(await window.codegravity.fsReadFile(${JSON.stringify(path.join(ws, 'hola.txt'))})).content.startsWith('hola\\ntecla mundo')`, 6000), fs.readFileSync(path.join(ws, 'hola.txt'), 'utf8'))
  check('and shows a comparison', !!await until(has('Cambios de prueba'), 5000))

  await js(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('Estado de prueba')).click()`)
  check('it opens terminals with its variables', !!await until(`document.querySelector('.xterm-rows') && [...document.querySelectorAll('.xterm-rows')].some(r => r.innerText.includes('[variable-ok]'))`, 10000) && await js(`return ${has('Terminal de prueba')}`))

  const state = fs.readFileSync(path.join(app.cfg, 'extension-data', 'prueba.panel', 'state.json'), 'utf8')
  check('its secrets are kept encrypted', JSON.parse(state).global.secreto === true && !state.includes('secreto-ñ'))
  await js(`document.querySelector('button[title="Extensions"]').click()`)
  await click('All', 'button'); await until(has('Running'), 5000)
  await js(`document.querySelector('button[title="Turn off"]').click()`)
  check('turned off, everything of it leaves', !!await until(`${has('Turned off')} && !${has('Estado de prueba')} && !${has('Prueba derecha')} && !${has('Terminal de prueba')}`, 6000))
  await js(`document.querySelector('button[title="Turn on"]').click()`)
  check('and it comes back', !!await until(has('Estado de prueba'), 8000))
  await js(`[...document.querySelectorAll('.group')].find(e => e.innerText.includes('Panel de prueba')).querySelector('button[title="Uninstall"]').click()`)
  check('uninstalling deletes it', !!await until(`!document.querySelector('button[title="Prueba izquierda"]')`, 8000) && !fs.existsSync(folder('prueba.panel')))
} catch (err) { check('the tests ran to the end', false, err.stack) }
app.stop()
registry.close()
summary(app)
