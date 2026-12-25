// Office previews, and looking for updates.
import fs from 'fs'
import path from 'path'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { launch, check, freshDir, summary } from './lib.mjs'

const ws = path.normalize(freshDir('office-ws'))
const save = (name, data) => fs.writeFileSync(path.join(ws, name), data)

const book = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Producto', 'Precio'], ['Café', 1234.5]]), 'Ventas')
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Segunda hoja']]), 'Otra')
save('planilla.xlsx', XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const rels = target => `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`
const types = (part, type) => `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="${part}" ContentType="${type}"/></Types>`
const zip = files => { const z = new JSZip(); for (const [n, c] of Object.entries(files)) z.file(n, c); return z.generateAsync({ type: 'nodebuffer' }) }

save('carta.docx', await zip({
  '[Content_Types].xml': types('/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'),
  '_rels/.rels': rels('word/document.xml'),
  'word/document.xml': `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Señor lector</w:t></w:r></w:p></w:body></w:document>`
}))
save('charla.pptx', await zip({
  '[Content_Types].xml': types('/ppt/slides/slide1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'),
  '_rels/.rels': rels('ppt/presentation.xml'),
  'ppt/slides/slide1.xml': `${xml}<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Primera diapositiva</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
}))

const app = await launch('office', 9336, { username: 'test', workspacePath: ws, provider: 'ollama', model: 'x', language: 'es', theme: 'dark' })
const { js, until, click } = app
try {
  await until(`document.body.innerText.includes('planilla.xlsx')`, 15000)
  await click('planilla.xlsx', 'span')
  check('Excel preview', await until(`[...document.querySelectorAll('td')].some(c => c.innerText === 'Café')`, 8000))
  await click('Otra', 'button')
  check('Excel sheets', await until(`[...document.querySelectorAll('td')].some(c => c.innerText === 'Segunda hoja')`, 4000))
  await click('carta.docx', 'span')
  check('Word preview keeps the formatting', await until(`[...document.querySelectorAll('strong')].some(c => c.innerText === 'Señor lector')`, 8000))
  await click('charla.pptx', 'span')
  check('PowerPoint preview', await until(`document.body.innerText.includes('Primera diapositiva')`, 8000))

  // Against the real releases: this build may be the published one or a newer one.
  await click('Ayuda', 'button'); await click('Buscar actualizaciones…', 'button')
  const said = await until(`/Tenés la última versión|Actualización disponible|No se pudo actualizar.*/.exec(document.body.innerText)?.[0]`, 20000)
  check('looks for updates', said && !said.startsWith('No se pudo'), said)
  await app.shot('shot-update.png')
} catch (err) { check('script finished', false, err.message); await app.shot('shot-fail-office.png').catch(() => {}) }
finally { app.stop(); summary(app) }
