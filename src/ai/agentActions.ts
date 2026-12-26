import type { ToolCall } from '@/types'
import type { TextEdit } from './edits'
import type { ToolName } from './tools'

/**
 * Tools written as plain text in the reply, for models that can't use them the native way. The
 * format is explained to the model in TEXT_INSTRUCTIONS (tools.ts).
 */

const BLOCK = /<<<(FILE|EDIT|CALL):[ \t]*(.+?)[ \t]*>>>\r?\n([\s\S]*?)<<<END_\1>>>/g
/** A block with no end marker means that the answer was cut off: using it would break the file. */
const CUT_BLOCK = /<<<(FILE|EDIT|CALL):[\s\S]*$/
const PAIR = /<<<OLD>>>\r?\n([\s\S]*?)<<<NEW>>>\r?\n([\s\S]*?)(?=<<<OLD>>>|$)/g
const ACTION_LINE = /^[ \t]*<<<(READ|LIST|SEARCH|FIND|RUN):[ \t]*(.+?)[ \t]*>>>[ \t]*\r?$/gm
const EMPTY_FENCE = /^```[^\n`]*\n\s*```[ \t]*$/gm

const LINES: Record<string, [ToolName, string]> = {
  READ: ['read_file', 'path'], LIST: ['list_folder', 'path'], SEARCH: ['search_text', 'text'], FIND: ['find_code', 'query'], RUN: ['run_command', 'command']
}

const withoutLastBreak = (text: string) => text.replace(/\r?\n$/, '')

/** Some models wrap the content in a markdown fence despite the instructions; it must not end up inside the file. */
function stripFence(path: string, content: string): string {
  if (/\.mdx?$/i.test(path)) return content
  return /^\s*```[^\n]*\n([\s\S]*?)\r?\n?```\s*$/.exec(content)?.[1] ?? content
}

function blockCall(kind: string, target: string, body: string): Omit<ToolCall, 'id'> {
  if (kind === 'FILE') return { name: 'write_file', input: { path: target, content: stripFence(target, withoutLastBreak(body)) } }
  if (kind === 'EDIT') {
    const edits: TextEdit[] = [...body.matchAll(PAIR)].map(([, old, next]) => ({ old_text: withoutLastBreak(old), new_text: withoutLastBreak(next) }))
    return { name: 'edit_file', input: { path: target, edits } }
  }
  try {
    return { name: target, input: JSON.parse(stripFence('', body)) }
  } catch {
    return { name: target, input: {}, invalid: body }
  }
}

/** Splits a reply into what to show and the tools it uses: first the changes to files, then the rest. */
export function parseReply(reply: string): { text: string; calls: ToolCall[] } {
  const changes: Omit<ToolCall, 'id'>[] = []
  const actions: Omit<ToolCall, 'id'>[] = []
  const text = reply
    // Blocks go first: a file may well contain text that looks like an action.
    .replace(BLOCK, (_block, kind: string, target: string, body: string) => {
      (kind === 'CALL' ? actions : changes).push(blockCall(kind, target, body))
      return ''
    })
    .replace(CUT_BLOCK, '')
    .replace(ACTION_LINE, (_line, kind: string, target: string) => {
      const [name, argument] = LINES[kind]
      actions.push({ name, input: { [argument]: target } })
      return ''
    })
    .replace(EMPTY_FENCE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text, calls: [...changes, ...actions].map((call, i) => ({ ...call, id: String(i) })) }
}

/** What to show of a reply that is still arriving: nothing from its first action on. */
export function visiblePart(reply: string): string {
  return reply.replace(/(^|\n)[ \t]*(```[^\n]*\n\s*)?(<{1,3}$|<<<[A-Z][\s\S]*$)/, '').trimEnd()
}

/** Files that usually hold passwords or keys. Their content would travel to the AI provider, so reading them is always asked. */
export function isSensitivePath(path: string): boolean {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (/^\.env\.(example|sample|template)$/.test(name)) return false
  return /\.git[\\/]config$/i.test(path) || /^\.env(\..+)?$/.test(name) || /\.(pem|key|pfx|p12|jks|keystore|kdbx)$/.test(name)
    || /^(id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pypirc|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/.test(name)
}
