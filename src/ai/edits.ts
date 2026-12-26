export interface TextEdit {
  old_text: string
  new_text: string
  /** Replace every place where `old_text` is, instead of requiring that there's only one. */
  all?: boolean
}

const toLf = (text: string) => text.replace(/\r\n/g, '\n')

/** First line of every run of lines equal to `wanted`, whatever spaces each one ends with. */
function looseMatches(lines: string[], wanted: string[]): number[] {
  const found: number[] = []
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    if (wanted.every((line, n) => line.trimEnd() === lines[i + n].trimEnd())) found.push(i)
  }
  return found
}

/**
 * Changes parts of a text. Either all the edits fit or none is made, and the error says what to
 * do about it: the model reads it. The result has LF line endings; the caller restores the file's.
 */
export function applyEdits(original: string, edits: TextEdit[]): { content: string } | { error: string } {
  let content = toLf(original)
  for (const [n, edit] of edits.entries()) {
    const which = edits.length > 1 ? `Edit ${n + 1}: ` : ''
    const old = toLf(edit.old_text)
    const next = toLf(edit.new_text)
    const fail = (why: string) => ({ error: `${which}${why} Nothing was changed.` })

    if (!old.trim()) {
      if (content.trim()) return fail('old_text is empty. Copy into it the exact text to replace.')
      content = next
      continue
    }
    const count = content.split(old).length - 1
    if (count === 1 || (count > 1 && edit.all)) {
      content = content.split(old).join(next)
      continue
    }
    if (count > 1) return fail(`old_text is in ${count} places. Include more of the lines around it so that there is only one, or set "all" to true.`)

    const lines = content.split('\n')
    const wanted = old.replace(/^\n+|\n+$/g, '').split('\n')
    const places = looseMatches(lines, wanted)
    if (places.length === 0) return fail('old_text is not in the file. Read the file again and copy the text exactly, with its indentation.')
    if (places.length > 1 && !edit.all) return fail(`old_text is in ${places.length} places. Include more of the lines around it so that there is only one, or set "all" to true.`)
    const replacement = next.replace(/^\n+|\n+$/g, '')
    // From the end, so the places still to do don't move. Overlapping ones count once.
    let limit = lines.length
    for (const at of places.reverse()) {
      if (at + wanted.length > limit) continue
      lines.splice(at, wanted.length, ...(replacement ? replacement.split('\n') : []))
      limit = at
    }
    content = lines.join('\n')
  }
  return { content }
}
