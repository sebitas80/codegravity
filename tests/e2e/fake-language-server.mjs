// A tiny language server for "Python": enough of the protocol to test the editor's side of it.
// Every line with "bad" is an error, and every word is defined where it appears first.
let buffer = Buffer.alloc(0)
const docs = new Map()
const send = message => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message })); process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`); process.stdout.write(body) }
const range = (line, from, to) => ({ start: { line, character: from }, end: { line, character: to } })
const check = uri => send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: docs.get(uri).split('\n').flatMap((text, i) => { const at = text.indexOf('bad'); return at < 0 ? [] : [{ range: range(i, at, at + 3), severity: 1, message: 'esto está mal', source: 'fake' }] }) } })
const wordAt = ({ textDocument, position }) => { const line = docs.get(textDocument.uri).split('\n')[position.line]; return [...line.matchAll(/\w+/g)].find(m => m.index <= position.character && m.index + m[0].length >= position.character)?.[0] }
const places = word => [...docs].flatMap(([uri, text]) => text.split('\n').flatMap((line, i) => [...line.matchAll(new RegExp(`\\b${word}\\b`, 'g'))].map(m => ({ uri, range: range(i, m.index, m.index + word.length) }))))

const requests = {
  initialize: () => ({ capabilities: { textDocumentSync: 1, hoverProvider: true, definitionProvider: true, renameProvider: true, documentFormattingProvider: true, completionProvider: { triggerCharacters: ['.'] } } }),
  'textDocument/hover': p => ({ contents: { kind: 'markdown', value: `ayuda de **${wordAt(p)}**` } }),
  'textDocument/completion': () => ({ isIncomplete: false, items: [{ label: 'sugerencia_del_servidor', kind: 3, insertText: 'sugerencia($1)', insertTextFormat: 2 }] }),
  // "otro" lives in a file nobody has opened.
  'textDocument/definition': p => wordAt(p) === 'otro' ? { uri: p.textDocument.uri.replace('uno.py', 'otro.py').replace('%3A', ':'), range: range(2, 4, 8) } : places(wordAt(p))[0],
  'textDocument/rename': p => ({ changes: { ...Object.fromEntries([...docs.keys()].map(uri => [uri, places(wordAt(p)).filter(l => l.uri === uri).map(l => ({ range: l.range, newText: p.newName }))])), [p.textDocument.uri.replace('uno.py', 'otro.py')]: [{ range: range(0, 0, 0), newText: `# ${p.newName}\n` }] } }),
  'textDocument/formatting': p => [{ range: range(0, 0, 0), newText: '# formateado\n' }]
}
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const head = buffer.indexOf('\r\n\r\n')
    if (head < 0) return
    const length = +/Content-Length: (\d+)/i.exec(buffer.subarray(0, head))[1]
    if (buffer.length < head + 4 + length) return
    const { id, method, params } = JSON.parse(buffer.subarray(head + 4, head + 4 + length).toString())
    buffer = buffer.subarray(head + 4 + length)
    if (method === 'textDocument/didOpen') { docs.set(params.textDocument.uri, params.textDocument.text); check(params.textDocument.uri) }
    else if (method === 'textDocument/didChange') { docs.set(params.textDocument.uri, params.contentChanges[0].text); check(params.textDocument.uri) }
    else if (method === 'textDocument/didClose') docs.delete(params.textDocument.uri)
    else if (id !== undefined && method) send({ id, result: requests[method]?.(params) ?? null })
  }
})
process.stdin.on('end', () => process.exit())
