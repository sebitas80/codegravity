import { useEditorStore } from '@/stores/editorStore'
import { basename } from './path'

/**
 * Shows two versions of a file side by side in a tab. `file` is relative to the repository. A
 * version is a commit, 'index' (what's staged) or 'disk' (the file as it is now, at `absPath`).
 */
export async function openDiff(repoPath: string, file: string, { from, to, absPath, label }: { from: string; to: string; absPath?: string; label: string }) {
  const read = async (version: string): Promise<{ content: string; isBinary: boolean }> => {
    if (version !== 'disk') return window.codegravity.gitShow(repoPath, version, file)
    const res = await window.codegravity.fsReadFile(absPath!)
    return { content: res.success ? res.content : '', isBinary: res.isBinary ?? false }
  }
  const [before, after] = await Promise.all([read(from), read(to)])
  const binary = before.isBinary || after.isBinary
  useEditorStore.getState().openFile({
    path: `diff:${from}:${to}:${file}`,
    name: `${basename(file)} (${label})`,
    kind: binary ? 'binary' : 'diff',
    // Line endings are git's business (it converts them), not a change worth marking in every line.
    original: binary ? '' : before.content.replace(/\r\n/g, '\n'),
    content: binary ? '' : after.content.replace(/\r\n/g, '\n'),
    diffOf: file,
    isDirty: false
  })
}
