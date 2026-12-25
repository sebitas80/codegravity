// mammoth ships no bundled types and there's no @types/mammoth package —
// this covers only the one function this project actually calls (DocxPreview).
declare module 'mammoth' {
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages: unknown[] }>
}
