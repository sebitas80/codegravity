export type FileKind = 'text' | 'image' | 'video' | 'audio' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'diff' | 'webview' | 'binary'

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml'
}

const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', m4v: 'video/mp4'
}

const AUDIO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac'
}

// Office/document formats with a dedicated read-only preview (see Editor.tsx). Legacy binary
// formats (.doc, .ppt, .odt, .odp) aren't included — the libraries used here (mammoth for
// Word, a slide-XML text extractor for PowerPoint) only understand the modern OOXML/zip-based
// formats, so those older ones still fall through to the generic "can't open" placeholder.
const OFFICE_KIND: Partial<Record<string, FileKind>> = {
  pdf: 'pdf',
  docx: 'docx',
  xls: 'xlsx', xlsx: 'xlsx', xlsb: 'xlsx', ods: 'xlsx',
  pptx: 'pptx'
}

// Extensions that are never editable text — don't try to open them as code.
const BINARY_EXT = new Set([
  'exe','dll','so','dylib','bin','obj','o','a','lib','class','pyc','wasm','node',
  'zip','rar','7z','gz','tar','bz2','xz','tgz','jar','war','iso','dmg','msi','apk','deb','rpm',
  'doc','odt','ppt','odp',
  'sqlite','sqlite3','db','dat','mdb','accdb',
  'ttf','otf','woff','woff2','eot',
  'psd','ai','sketch','fig','xcf','blend','fbx','glb','gltf','stl',
  'pak','pyd','dylib','lock~','swp','ds_store'
])

export function getFileKind(name: string): { kind: FileKind; mime: string } {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (IMAGE_MIME[ext]) return { kind: 'image', mime: IMAGE_MIME[ext] }
  if (VIDEO_MIME[ext]) return { kind: 'video', mime: VIDEO_MIME[ext] }
  if (AUDIO_MIME[ext]) return { kind: 'audio', mime: AUDIO_MIME[ext] }
  if (OFFICE_KIND[ext]) return { kind: OFFICE_KIND[ext]!, mime: '' }
  if (BINARY_EXT.has(ext)) return { kind: 'binary', mime: '' }
  return { kind: 'text', mime: 'text/plain' }
}
