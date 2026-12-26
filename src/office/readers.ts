import docWasm from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy_doc_direct_bg.wasm?url'
import docModule from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy-doc-source-module.mjs?url'
import xlsWasm from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy_xls_direct_bg.wasm?url'
import xlsModule from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy-xls-source-module.mjs?url'
import pptWasm from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy_ppt_direct_bg.wasm?url'
import pptModule from '../../node_modules/@silurus/ooxml-legacy-office/dist/legacy-ppt-source-module.mjs?url'
import odtWasm from '../../node_modules/@silurus/ooxml-opendocument/dist/opendocument_odt_bg.wasm?url'
import odtModule from '../../node_modules/@silurus/ooxml-opendocument/dist/odt-source-module.mjs?url'
import odsWasm from '../../node_modules/@silurus/ooxml-opendocument/dist/opendocument_ods_bg.wasm?url'
import odsModule from '../../node_modules/@silurus/ooxml-opendocument/dist/ods-source-module.mjs?url'
import odpWasm from '../../node_modules/@silurus/ooxml-opendocument/dist/opendocument_odp_bg.wasm?url'
import odpModule from '../../node_modules/@silurus/ooxml-opendocument/dist/odp-source-module.mjs?url'

/**
 * Where a reader finds one of its two files. On macOS and Linux the app's own files are at `tauri://`, a kind of
 * address the readers turn down; there they get the file from memory.
 */
const found = new Map<string, Promise<string>>()
function address(file: string, type: string) {
  const url = new URL(file, location.href).href
  if (/^https?:/.test(url)) return url
  if (!found.has(url)) {
    const copy = fetch(url).then(r => r.arrayBuffer()).then(bytes => URL.createObjectURL(new Blob([bytes], { type })))
    copy.catch(() => found.delete(url))
    found.set(url, copy)
  }
  return found.get(url)!
}
const parts = async (wasm: string, module: string) => ({ wasmUrl: await address(wasm, 'application/wasm'), moduleUrl: await address(module, 'text/javascript') })

/** The readers of Office 97 and OpenDocument files, as the option each viewer takes. */
export const doc = async () => ({ legacyDoc: (await import('@silurus/ooxml-legacy-office/doc')).createLegacyDoc(await parts(docWasm, docModule)) })
export const xls = async () => ({ legacyXls: (await import('@silurus/ooxml-legacy-office/xls')).createLegacyXls(await parts(xlsWasm, xlsModule)) })
export const ppt = async () => ({ legacyPpt: (await import('@silurus/ooxml-legacy-office/ppt')).createLegacyPpt(await parts(pptWasm, pptModule)) })
export const odt = async () => ({ odt: (await import('@silurus/ooxml-opendocument/odt')).createOdt(await parts(odtWasm, odtModule)) })
export const ods = async () => ({ ods: (await import('@silurus/ooxml-opendocument/ods')).createOds(await parts(odsWasm, odsModule)) })
export const odp = async () => ({ odp: (await import('@silurus/ooxml-opendocument/odp')).createOdp(await parts(odpWasm, odpModule)) })
