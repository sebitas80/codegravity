// Maps a filename to a vscode-icons Iconify icon name, so the Explorer shows
// the same per-type icons as VS Code's default icon theme.

const PREFIX = 'vscode-icons:'

const BY_FILENAME: Record<string, string> = {
  'package.json': 'file-type-npm',
  'package-lock.json': 'file-type-npm',
  'yarn.lock': 'file-type-yarn',
  'pnpm-lock.yaml': 'file-type-pnpm',
  'tsconfig.json': 'file-type-tsconfig',
  'jsconfig.json': 'file-type-jsconfig',
  '.gitignore': 'file-type-git',
  '.gitattributes': 'file-type-git',
  '.gitmodules': 'file-type-git',
  'dockerfile': 'file-type-docker',
  'license': 'file-type-license',
  'license.md': 'file-type-license',
  'license.txt': 'file-type-license',
  '.npmrc': 'file-type-npm',
  '.editorconfig': 'file-type-editorconfig'
}

const BY_EXT: Record<string, string> = {
  ts: 'file-type-typescript', mts: 'file-type-typescript', cts: 'file-type-typescript',
  tsx: 'file-type-reactts',
  js: 'file-type-js', mjs: 'file-type-js', cjs: 'file-type-js',
  jsx: 'file-type-reactjs',
  json: 'file-type-json', jsonc: 'file-type-json',
  html: 'file-type-html', htm: 'file-type-html',
  css: 'file-type-css', scss: 'file-type-scss', sass: 'file-type-sass', less: 'file-type-less',
  md: 'file-type-markdown', mdx: 'file-type-markdown',
  py: 'file-type-python', pyw: 'file-type-python',
  rs: 'file-type-rust', go: 'file-type-go', java: 'file-type-java',
  c: 'file-type-c', h: 'file-type-cpp', hpp: 'file-type-cpp', cpp: 'file-type-cpp', cc: 'file-type-cpp', cxx: 'file-type-cpp',
  cs: 'file-type-csharp', php: 'file-type-php', rb: 'file-type-ruby',
  sh: 'file-type-shell', bash: 'file-type-shell', zsh: 'file-type-shell',
  yml: 'file-type-yaml', yaml: 'file-type-yaml',
  xml: 'file-type-xml', svg: 'file-type-svg',
  png: 'file-type-image', jpg: 'file-type-image', jpeg: 'file-type-image', gif: 'file-type-image',
  webp: 'file-type-image', bmp: 'file-type-image', ico: 'file-type-image',
  mp4: 'file-type-video', webm: 'file-type-video', mov: 'file-type-video', mkv: 'file-type-video', avi: 'file-type-video', m4v: 'file-type-video',
  mp3: 'file-type-audio', wav: 'file-type-audio', ogg: 'file-type-audio', flac: 'file-type-audio', m4a: 'file-type-audio', aac: 'file-type-audio',
  vue: 'file-type-vue', swift: 'file-type-swift', kt: 'file-type-kotlin', kts: 'file-type-kotlin',
  txt: 'file-type-text', log: 'file-type-log',
  lock: 'file-type-yarn',
  zip: 'file-type-zip', rar: 'file-type-zip', '7z': 'file-type-zip', gz: 'file-type-zip',
  tar: 'file-type-zip', bz2: 'file-type-zip', xz: 'file-type-zip', tgz: 'file-type-zip',
  jar: 'file-type-zip', war: 'file-type-zip',
  pdf: 'file-type-pdf2',
  doc: 'file-type-word', docx: 'file-type-word', odt: 'file-type-word',
  xls: 'file-type-excel', xlsx: 'file-type-excel', ods: 'file-type-excel',
  ppt: 'file-type-powerpoint', pptx: 'file-type-powerpoint', odp: 'file-type-powerpoint',
  exe: 'file-type-binary', dll: 'file-type-binary', msi: 'file-type-binary'
}

export function getFileIconName(name: string): string {
  const lower = name.toLowerCase()
  if (BY_FILENAME[lower]) return PREFIX + BY_FILENAME[lower]
  if (lower.endsWith('.d.ts')) return PREFIX + 'file-type-typescriptdef'
  if (lower.includes('tailwind.config')) return PREFIX + 'file-type-tailwind'
  if (lower.includes('vite.config')) return PREFIX + 'file-type-vite'
  if (lower.includes('postcss.config')) return PREFIX + 'file-type-postcss'
  if (lower.startsWith('.eslintrc') || lower.includes('eslint.config')) return PREFIX + 'file-type-eslint'
  const ext = lower.split('.').pop() ?? ''
  return PREFIX + (BY_EXT[ext] ?? 'default-file')
}

export function getFolderIconName(open: boolean): string {
  return PREFIX + (open ? 'default-folder-opened' : 'default-folder')
}
