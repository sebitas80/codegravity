import { isRevealing, useEditorStore } from '@/stores/editorStore'
import { useExplorerStore } from '@/stores/explorerStore'
import { joinPath, relativeTo } from '@/utils/path'
import { isSensitivePath } from './agentActions'
import type { ChatImage } from '@/types'

/** The tools that look and run. Asking for permission is up to whoever calls them (agentStore). */

const MAX_READ_CHARS = 60_000
const MAX_SEARCH_RESULTS = 100
const MAX_PLACES = 8

export interface StepResult { ok: boolean; output: string; images?: ChatImage[] }

/** A file as the user currently sees it: the tab's content if it's open (it may have unsaved edits), else what's on disk. */
export async function readCurrentContent(absPath: string): Promise<{ content: string; exists: boolean; isBinary: boolean }> {
  const open = useEditorStore.getState().openFiles.find(f => f.path === absPath && f.kind === 'text')
  // While a change is being "typed" in its tab, only the disk has all of it.
  if (open && !isRevealing(absPath)) return { content: open.content, exists: true, isBinary: false }
  const res = await window.codegravity.fsReadFile(absPath)
  return { content: res.success ? res.content : '', exists: res.success, isBinary: res.isBinary ?? false }
}

export async function readForAgent(root: string, rel: string, from?: number, to?: number): Promise<StepResult> {
  const file = await readCurrentContent(joinPath(root, rel))
  if (!file.exists) return { ok: false, output: 'There is no such file.' }
  if (file.isBinary) return { ok: false, output: 'It is a binary file.' }
  let { content } = file
  let start = 1
  const lines = content.split('\n')
  if (from !== undefined || to !== undefined) {
    start = Math.max(1, from ?? 1)
    const end = Math.min(lines.length, to ?? lines.length)
    if (start > end) return { ok: false, output: `The file has ${lines.length} lines.` }
    content = lines.slice(start - 1, end).join('\n')
  }
  if (content.length <= MAX_READ_CHARS) return { ok: true, output: content || '(empty)' }
  const shown = content.slice(0, content.lastIndexOf('\n', MAX_READ_CHARS) + 1 || MAX_READ_CHARS)
  const last = start + shown.split('\n').length - 2
  return { ok: true, output: `${shown}[…that was up to line ${last} of ${lines.length}: read the rest in parts, or search in it]` }
}

export async function listForAgent(root: string, rel: string | null): Promise<StepResult> {
  const res = await window.codegravity.fsReadDir(rel ? joinPath(root, rel) : root)
  if (!res.success) return { ok: false, output: res.error ?? 'There is no such folder.' }
  return { ok: true, output: res.entries.map(e => e.isDirectory ? `${e.name}/` : e.name).join('\n') || '(empty)' }
}

export async function searchForAgent(root: string, query: string): Promise<StepResult> {
  const res = await window.codegravity.searchInFiles(query, root, MAX_SEARCH_RESULTS)
  if (!res.success) return { ok: false, output: res.error ?? 'The search failed.' }
  // A search must not be a way around the question that reading these files always gets.
  const lines = res.results
    .filter(r => !isSensitivePath(r.file))
    .map(r => `${relativeTo(root, r.file) || r.file}:${r.lineNumber}: ${r.line.trim()}`)
  if (res.results.length >= MAX_SEARCH_RESULTS) lines.push(`[…only the first ${MAX_SEARCH_RESULTS} results]`)
  return { ok: true, output: lines.join('\n') || 'No results.' }
}

export async function findForAgent(root: string, query: string): Promise<StepResult> {
  // Some more than needed: the ones in files with passwords are left out.
  const { places } = await window.codegravity.codeFind(root, query, MAX_PLACES * 2, true)
  const found = places.filter(p => !isSensitivePath(p.path)).slice(0, MAX_PLACES)
  if (found.length === 0) return { ok: true, output: 'No results.' }
  return { ok: true, output: found.map(p => `--- ${p.path}, lines ${p.start}-${p.end}${p.name ? ` (${p.name})` : ''}\n${p.text ?? ''}`).join('\n\n') }
}

export async function runForAgent(root: string, command: string, requestId: string, onOutput: (text: string) => void): Promise<StepResult> {
  const res = await window.codegravity.agentRun(command, root, requestId, onOutput)
  // It may have changed any file.
  void useExplorerStore.getState().refresh()
  void useEditorStore.getState().reloadCleanFiles()
  const end = res.ended === 'timeout' ? 'It was stopped for taking more than 5 minutes.' : res.ended === 'exit' ? `Exit code: ${res.exitCode}` : ''
  return { ok: res.ended === 'exit' && res.exitCode === 0, output: [res.output, end].filter(Boolean).join('\n') }
}
