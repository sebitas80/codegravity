import { diffLines } from 'diff'

export type DiffLineType = 'add' | 'remove' | 'context'

export interface DiffLine {
  type: DiffLineType
  text: string
  oldLineNo: number | null
  newLineNo: number | null
}

export interface FileDiff {
  path: string
  /** The file didn't exist before, so undoing the change deletes it. */
  isNew: boolean
  oldContent: string
  newContent: string
  lines: DiffLine[]
  additions: number
  deletions: number
}

export function computeFileDiff(path: string, oldContent: string, newContent: string, isNew = false): FileDiff {
  const parts = diffLines(oldContent, newContent)
  const lines: DiffLine[] = []
  let oldNo = 1
  let newNo = 1
  let additions = 0
  let deletions = 0

  for (const part of parts) {
    const partLines = part.value.split('\n')
    if (partLines[partLines.length - 1] === '') partLines.pop()

    for (const text of partLines) {
      if (part.added) {
        lines.push({ type: 'add', text, oldLineNo: null, newLineNo: newNo++ })
        additions++
      } else if (part.removed) {
        lines.push({ type: 'remove', text, oldLineNo: oldNo++, newLineNo: null })
        deletions++
      } else {
        lines.push({ type: 'context', text, oldLineNo: oldNo++, newLineNo: newNo++ })
      }
    }
  }

  return { path, isNew, oldContent, newContent, lines, additions, deletions }
}
