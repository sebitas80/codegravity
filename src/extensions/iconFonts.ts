import type { InstalledExtension } from '@/stores/extensionsStore'

/** The icons that extensions bring in fonts of their own, usable by name like the app's. */
let round = 0
const sheet = document.head.appendChild(document.createElement('style'))
export async function loadIconFonts(extensions: InstalledExtension[]) {
  const mine = ++round, fonts = new Map<string, Promise<string | null>>(), rules: string[] = []
  for (const { id, contributes } of extensions) for (const [name, icon] of Object.entries<any>(contributes.icons ?? {})) {
    const { fontPath, fontCharacter } = icon?.default ?? {}
    if (!/^[\w-]+$/.test(name) || typeof fontPath !== 'string' || typeof fontCharacter !== 'string') continue
    const key = `${id}/${fontPath}`
    if (!fonts.has(key)) fonts.set(key, window.codegravity.extIcon(id, fontPath))
    rules.push(`.codicon.codicon-${name}::before{font-family:"icons-${[...fonts.keys()].indexOf(key)}";content:"${fontCharacter.replace(/"/g, '')}"}`)
  }
  const urls = await Promise.all(fonts.values())
  if (mine === round) sheet.textContent = urls.map((url, i) => url ? `@font-face{font-family:"icons-${i}";src:url("${url}")}` : '').join('') + rules.join('')
}
