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
save('planilla.xlsb', XLSX.write(book, { type: 'buffer', bookType: 'xlsb' }))

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const rels = target => `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`
const types = (part, type) => `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="${part}" ContentType="${type}"/></Types>`
const zip = files => { const z = new JSZip(); for (const [n, c] of Object.entries(files)) z.file(n, c); return z.generateAsync({ type: 'nodebuffer' }) }

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const relations = (...list) => `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
const color = (name, hex) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`
const theme = `${xml}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="T">${[['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '1F497D'], ['lt2', 'EEECE1'], ['accent1', '4F81BD'], ['accent2', 'C0504D'], ['accent3', '9BBB59'], ['accent4', '8064A2'], ['accent5', '4BACC6'], ['accent6', 'F79646'], ['hlink', '0000FF'], ['folHlink', '800080']].map(c => color(...c)).join('')}</a:clrScheme><a:fontScheme name="T"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="T"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`

// A pie chart, the same in any of them.
const point = (n, v) => `<c:pt idx="${n}"><c:v>${v}</c:v></c:pt>`
const pie = `${xml}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:layout/><c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numRef><c:f>x</c:f><c:numCache><c:ptCount val="3"/>${point(0, 5)}${point(1, 3)}${point(2, 2)}</c:numCache></c:numRef></c:val></c:ser></c:pieChart></c:plotArea><c:legend><c:legendPos val="r"/></c:legend></c:chart></c:chartSpace>`

// A letter with a link that must not work, and a piece of web page that must not run.
const letter = await zip({
  '[Content_Types].xml': types('/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml').replace('</Types>', '<Default Extension="html" ContentType="text/html"/><Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'),
  '_rels/.rels': rels('word/document.xml'),
  'word/_rels/document.xml.rels': relations(['bad', 'hyperlink', 'javascript:window.hacked=1', 'External'], ['good', 'hyperlink', 'https://example.com/', 'External'], ['chunk', 'aFChunk', 'chunk.html'], ['c', 'chart', 'charts/chart1.xml']),
  'word/charts/chart1.xml': pie,
  'word/chunk.html': '<script>parent.hacked=2</script>',
  'word/document.xml': `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="C00000"/><w:sz w:val="40"/></w:rPr><w:t>Señor lector</w:t></w:r></w:p><w:p><w:hyperlink r:id="bad"><w:r><w:t>enlace malo</w:t></w:r></w:hyperlink><w:hyperlink r:id="good"><w:r><w:t>enlace bueno</w:t></w:r></w:hyperlink></w:p><w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="3600000" cy="2400000"/><wp:docPr id="5" name="G"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="c"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:altChunk r:id="chunk"/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
})
save('carta.docx', letter)
save('copia.docx', letter)

const P = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"`
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
const slide = (text, back) => `${xml}<p:sld ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${back}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="4572000" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="es" sz="2400"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
// The shape of slide 2 fades in with a click.
const timing = `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"/><p:tgtEl><p:spTgt spid="2"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="7" dur="300"/><p:tgtEl><p:spTgt spid="2"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`
const DECK = 12
const slides = Array.from({ length: DECK }, (_, i) => i + 1)
save('charla.pptx', await zip({
  '[Content_Types].xml': types('/ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'),
  '_rels/.rels': rels('ppt/presentation.xml'),
  'ppt/presentation.xml': `${xml}<p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="m"/></p:sldMasterIdLst><p:sldIdLst>${slides.map(n => `<p:sldId id="${255 + n}" r:id="s${n}"/>`).join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': relations(['m', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...slides.map(n => [`s${n}`, 'slide', `slides/slide${n}.xml`])),
  'ppt/slideMasters/slideMaster1.xml': `${xml}<p:sldMaster ${P}><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:sldMaster>`,
  'ppt/slideMasters/_rels/slideMaster1.xml.rels': relations(['l', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['t', 'theme', '../theme/theme1.xml']),
  'ppt/slideLayouts/slideLayout1.xml': `${xml}<p:sldLayout ${P}><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld></p:sldLayout>`,
  'ppt/slideLayouts/_rels/slideLayout1.xml.rels': relations(['m', 'slideMaster', '../slideMasters/slideMaster1.xml']),
  'ppt/theme/theme1.xml': theme,
  ...Object.fromEntries(slides.flatMap(n => [
    [`ppt/slides/slide${n}.xml`, slide(n === 1 ? 'Primera  diapositiva &lt;img src=x onerror=window.hacked=3&gt;' : `Diapositiva ${n}`, '102040').replace('</p:sld>', n === 2 ? `${timing}</p:sld>` : '</p:sld>')],
    [`ppt/slides/_rels/slide${n}.xml.rels`, relations(['l', 'slideLayout', '../slideLayouts/slideLayout1.xml'])]
  ]))
}))

// A sheet as Excel writes them: colours, a merged title, a border, a chart, a hidden row, and a cell that turns green above 1000.
const X = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"`
const report = await zip({
  '[Content_Types].xml': `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`,
  '_rels/.rels': rels('xl/workbook.xml'),
  'xl/workbook.xml': `${xml}<workbook ${X}><sheets><sheet name="Informe" sheetId="1" r:id="s"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': relations(['s', 'worksheet', 'worksheets/sheet1.xml'], ['y', 'styles', 'styles.xml'], ['t', 'theme', 'theme/theme1.xml']),
  'xl/theme/theme1.xml': theme,
  'xl/styles.xml': `${xml}<styleSheet ${X}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><color theme="0"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill></fills><borders count="2"><border/><border><bottom style="medium"><color rgb="FFFF0000"/></bottom></border></borders><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0"><alignment horizontal="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1"/></cellXfs><dxfs count="1"><dxf><fill><patternFill><bgColor rgb="FF00FF80"/></patternFill></fill></dxf></dxfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': `${xml}<worksheet ${X}><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="30" customWidth="1"/></cols><sheetData><row r="1" ht="30" customHeight="1"><c r="A1" s="1" t="inlineStr"><is><t>Resumen</t></is></c><c r="B1" s="1"/></row><row r="2"><c r="A2" t="inlineStr"><is><t>Total</t></is></c><c r="B2" s="2"><v>1234.5</v></c></row><row r="3" hidden="1"><c r="A3" t="inlineStr"><is><t>Oculto</t></is></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells><conditionalFormatting sqref="B2"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>1000</formula></cfRule></conditionalFormatting><drawing r:id="d"/></worksheet>`,
  'xl/worksheets/_rels/sheet1.xml.rels': relations(['d', 'drawing', '../drawings/drawing1.xml']),
  'xl/drawings/drawing1.xml': `${xml}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>18</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="G"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL}" r:id="c"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`,
  'xl/drawings/_rels/drawing1.xml.rels': relations(['c', 'chart', '../charts/chart1.xml']),
  'xl/charts/chart1.xml': pie
})
save('informe.xlsx', report)
save('informe.xlsb', report) // what's inside is read as XML by the second reader
const old = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(old, XLSX.utils.aoa_to_sheet([['Formato viejo']]), 'Vieja')
save('vieja.xls', XLSX.write(old, { type: 'buffer', bookType: 'biff8' }))
save('libre.ods', XLSX.write(old, { type: 'buffer', bookType: 'ods' }))
const ODF = 'urn:oasis:names:tc:opendocument:xmlns'
const odf = (type, body) => zip({
  mimetype: `application/vnd.oasis.opendocument.${type}`,
  'META-INF/manifest.xml': `${xml}<manifest:manifest xmlns:manifest="${ODF}:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.${type}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
  'content.xml': `${xml}<office:document-content xmlns:office="${ODF}:office:1.0" xmlns:text="${ODF}:text:1.0" xmlns:draw="${ODF}:drawing:1.0" xmlns:svg="${ODF}:svg-compatible:1.0" office:version="1.2"><office:body>${body}</office:body></office:document-content>`
})
save('nota.odt', await odf('text', '<office:text><text:h text:outline-level="1">Nota libre</text:h><text:p>Hola</text:p></office:text>'))
save('libre.odp', await odf('presentation', '<office:presentation><draw:page draw:name="p1"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="15cm" svg:height="3cm"><draw:text-box><text:p>Diapositiva libre</text:p></draw:text-box></draw:frame></draw:page></office:presentation>'))
for (const name of ['show.ppt', 'sample.doc', 'second.doc', 'drawing.emf']) fs.copyFileSync(new URL(`files/${name}`, import.meta.url), path.join(ws, name))
save('rota.pptx', 'esto no es una presentación')

const app = await launch('office', 9336, { username: 'test', workspacePath: ws, provider: 'ollama', model: 'x', language: 'es', theme: 'dark' })
const { js, until, click, key } = app
try {
  await until(`document.body.innerText.includes('planilla.xlsb')`, 15000)
  await click('planilla.xlsb', 'span')
  check('Excel preview', await until(`[...document.querySelectorAll('td')].some(c => c.innerText === 'Café')`, 8000))
  await click('Otra', 'button')
  check('Excel sheets', await until(`[...document.querySelectorAll('td')].some(c => c.innerText === 'Segunda hoja')`, 4000))
  // The first reader draws on canvases: what it wrote is in the layer to select text, and the rest is looked at by its colours.
  const ready = kind => until(`!!document.querySelector('[data-preview=${kind}][data-ready]')`, 12000)
  const painted = (...colors) => until(`${JSON.stringify(colors)}.every(([r, g, b]) => [...document.querySelectorAll('[data-preview] canvas')].some(k => {
    if (!k.width) return
    const copy = new OffscreenCanvas(k.width, k.height).getContext('2d'); copy.drawImage(k, 0, 0)
    const d = copy.getImageData(0, 0, k.width, k.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 12 && ++n > 200) return true
  }))`, 5000)
  const PIE = [[79, 129, 189], [192, 80, 77], [155, 187, 89]]
  const written = (kind, text) => until(`document.querySelector('[data-preview=${kind}]')?.innerText.replace(/\\s+/g, '').includes('${text.replaceAll(' ', '')}')`, 5000)

  await click('informe.xlsx', 'span')
  check('Excel: opens', await ready('xlsx'))
  check('Excel: conditional formatting, and the chart', await painted([0, 255, 128], ...PIE))
  await app.shot('shot-excel.png')
  const cell = text => `[...document.querySelectorAll('td')].find(c => c.innerText.trim() === '${text}')`
  await click('informe.xlsb', 'span')
  check('Excel: the title is merged, coloured, bold and centered', await until(`(() => { const c = ${cell('Resumen')}; if (!c) return; const s = getComputedStyle(c.querySelector('div')), t = getComputedStyle(c.querySelector('span')); return c.colSpan === 2 && getComputedStyle(c).backgroundColor === 'rgb(79, 129, 189)' && s.color === 'rgb(255, 255, 255)' && s.fontWeight === '700' && t.textAlign === 'center' })()`, 8000))
  check('Excel: number format and border', await js(`return (() => { const c = ${cell('$1,234.50')}; return !!c && getComputedStyle(c).borderBottom === '2px solid rgb(255, 0, 0)' })()`))
  check('Excel: sizes, and the hidden row stays hidden', await js(`return (() => { const c = ${cell('Total')}; return !${cell('Oculto')} && c.offsetWidth > 200 && ${cell('Resumen')}.offsetHeight === 40 })()`))
  check('Excel: the chart is drawn, in colour', await until(`(() => { const k = document.querySelector('[data-drawings]')?.shadowRoot?.querySelector('canvas'); if (!k?.width) return; const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.max(d[i], d[i+1], d[i+2]) - Math.min(d[i], d[i+1], d[i+2]) > 60) return true })()`, 8000))
  await click('vieja.xls', 'span')
  check('Excel: old .xls', await until(`!!document.querySelector('[data-preview=xls][data-ready]') || (${cell('Formato viejo')} && true)`, 8000))
  await click('libre.ods', 'span')
  check('Excel: .ods', await until(`!!document.querySelector('[data-preview=ods][data-ready]') || (${cell('Formato viejo')} && true)`, 8000))

  const inside = `document.querySelector('[data-preview]')?.shadowRoot`
  await click('carta.docx', 'span')
  check('Word: opens', await ready('docx') && await written('docx', 'Señor lector'))
  check('Word: its chart is drawn', await painted([68, 114, 196], [237, 125, 49], [165, 165, 165])) // it has no theme: Office's own colours
  check('Word: no link to run code', await js(`return !document.querySelector('[data-preview] iframe, [data-preview] a[href^="javascript"]')`))
  await app.shot('shot-word.png')
  await click('nota.odt', 'span')
  check('OpenDocument: .odt', await ready('odt') && await written('odt', 'Nota libre'))
  await click('libre.odp', 'span')
  check('OpenDocument: .odp', await ready('odp') && await written('odp', 'Diapositiva libre'))
  await click('show.ppt', 'span')
  check('PowerPoint 97: .ppt', await ready('ppt') && await written('ppt', 'Title of the first slide'))
  await click('sample.doc', 'span')
  check('Word 97: .doc', await ready('doc') && await written('doc', 'This is page 1'))
  await click('second.doc', 'span')
  check('Word 97: the second reader, which says so', await until(`document.body.innerText.includes('puede') && document.querySelector('[data-preview=doc]')?.shadowRoot?.querySelector('table')?.innerText.includes('K')`, 8000))
  await app.shot('shot-doc.png')
  await click('drawing.emf', 'span')
  check('a Windows drawing by itself', await until(`(document.querySelector('img[alt="drawing.emf"]')?.naturalWidth ?? 0) > 50`, 8000))

  await click('charla.pptx', 'span')
  check('PowerPoint: the slide has its background, shape and text', await until(`(() => { const p = ${inside}?.querySelector('[data-slide="1"]'); if (!p?.textContent.includes('Primera')) return; const colors = [...p.querySelectorAll('*')].flatMap(e => [getComputedStyle(e).backgroundColor, getComputedStyle(e).fill]); return colors.includes('rgb(16, 32, 64)') && colors.some(c => c === 'rgb(192, 80, 77)') && Math.abs(p.offsetWidth / p.offsetHeight - 16 / 9) < .02 })()`, 8000))
  await app.shot('shot-powerpoint.png')
  check('PowerPoint: far slides are drawn when reached', await js(`return !${inside}.querySelector('[data-slide="${DECK}"]').childElementCount`)
    && await until(`(${inside}.querySelector('[data-slide="${DECK}"]').scrollIntoView(), ${inside}.querySelector('[data-slide="${DECK}"]').textContent.includes('Diapositiva ${DECK}'))`, 5000))
  // The show, from the second slide.
  const show = `document.querySelector('[data-slideshow]')`
  const shape = `${show}?.shadowRoot.querySelector('[data-el="2"]')`
  await js(`${inside}.querySelector('[data-slide="2"]').scrollIntoView()`)
  await click('Presentar', 'button')
  check('PowerPoint: the show hides what comes in later', await until(`${show}?.dataset.slide === '2' && ${shape}?.style.visibility === 'hidden'`, 6000))
  await key('ArrowRight')
  check('PowerPoint: a key brings it in, another goes on', await until(`${shape}.style.visibility !== 'hidden' && ${shape}.getAnimations().length === 0`, 4000) && (await key('ArrowRight'), await until(`${show}.dataset.slide === '3'`, 4000)))
  await key('Escape')
  check('PowerPoint: Esc closes the show', await until(`!${show}`, 4000))
  await click('rota.pptx', 'span')
  check('a broken file says so', await until(`document.body.innerText.includes('No se pudo previsualizar')`, 5000))
  // Where the first reader can't work, the second one takes its place.
  await js(`window.Worker = class { constructor() { throw new Error('no workers') } }`)
  await click('copia.docx', 'span')
  check('Word: a page, with its formatting', await until(`(() => { const r = ${inside}, s = [...r?.querySelectorAll('section span') ?? []].find(x => x.textContent === 'Señor lector'); if (!s) return; const c = getComputedStyle(s); return c.fontWeight === '700' && c.color === 'rgb(192, 0, 0)' && getComputedStyle(s.closest('p')).textAlign === 'center' && r.querySelector('section').offsetWidth > 700 })()`, 8000))
  check('Word: only safe links are kept', await js(`return (() => { const a = [...${inside}.querySelectorAll('a')]; return a.length === 2 && !a[0].hasAttribute('href') && a[1].href === 'https://example.com/' && !${inside}.querySelector('iframe') })()`))
  check('nothing in a document ran', await js(`return window.hacked === undefined`), await js(`return String(window.hacked)`))

  // Against the real releases: this build may be the published one or a newer one.
  await click('Ayuda', 'button'); await click('Buscar actualizaciones…', 'button')
  const said = await until(`/Tenés la última versión|Actualización disponible|No se pudo actualizar.*/.exec(document.body.innerText)?.[0]`, 20000)
  check('looks for updates', said && !said.startsWith('No se pudo'), said)
  await app.shot('shot-update.png')
} catch (err) { check('script finished', false, err.message); await app.shot('shot-fail-office.png').catch(() => {}) }
finally { app.stop(); summary(app) }
