import { buildPresentation, renderSlide, type PptxFiles } from '@aiden0z/pptx-renderer'

const EMU = 9525
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (list: { id: string; type: string; target: string }[]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(r =>
    `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
const COLORS = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'

export interface Drawing {
  /** DrawingML objects, already as slide objects (`p:sp`, `p:pic`, `p:graphicFrame`…). */
  objects: string
  charts: Map<string, string>
  media: Map<string, Uint8Array>
  relations: { id: string; type: string; target: string }[]
  theme: string
  width: number
  height: number
}

/**
 * Charts, pictures and shapes are the same format in every Office program. The ones in a
 * spreadsheet are put on a slide made up here, and drawn by what draws the presentations.
 */
export function renderDrawing(d: Drawing) {
  const files: PptxFiles = {
    contentTypes: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    presentation: `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="${Math.round(d.width * EMU)}" cy="${Math.round(d.height * EMU)}"/></p:presentation>`,
    presentationRels: rels([
      { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
      { id: 'rId2', type: 'slide', target: 'slides/slide1.xml' }
    ]),
    slides: new Map([['ppt/slides/slide1.xml', `${XML}<p:sld ${NS}><p:cSld><p:spTree>${TREE}${d.objects}</p:spTree></p:cSld></p:sld>`]]),
    slideRels: new Map([['ppt/slides/_rels/slide1.xml.rels', rels([
      { id: 'layout', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, ...d.relations
    ])]]),
    slideLayouts: new Map([['ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS}><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld></p:sldLayout>`]]),
    slideLayoutRels: new Map([['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([
      { id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }
    ])]]),
    slideMasters: new Map([['ppt/slideMasters/slideMaster1.xml', `${XML}<p:sldMaster ${NS}><p:cSld><p:spTree>${TREE}</p:spTree></p:cSld>${COLORS}</p:sldMaster>`]]),
    slideMasterRels: new Map([['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' }
    ])]]),
    themes: new Map([['ppt/theme/theme1.xml', d.theme]]),
    media: d.media,
    charts: d.charts,
    chartStyles: new Map(),
    chartColors: new Map(),
    diagramDrawings: new Map()
  }
  const deck = buildPresentation(files)
  const handle = renderSlide(deck, deck.slides[0], { externalMedia: 'block', pdfjs: false })
  handle.element.style.backgroundColor = 'transparent'
  return handle
}
