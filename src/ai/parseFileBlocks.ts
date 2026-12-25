export interface ParsedFileBlock {
  path: string
  content: string
}

const FILE_BLOCK_RE = /<<<FILE:\s*(.+?)\s*>>>\r?\n([\s\S]*?)<<<END_FILE>>>/g

/**
 * Splits an assistant response into prose text and structured file-content
 * blocks. This is how the agent proposes code changes — never as a plain
 * markdown code fence, so the UI can render them as a real diff instead of
 * raw text in the chat.
 */
export function parseFileBlocks(response: string): { text: string; files: ParsedFileBlock[] } {
  // Keyed by path: when a model emits the same file twice, the last version is the one it settled on.
  const files = new Map<string, ParsedFileBlock>()
  const text = response
    .replace(FILE_BLOCK_RE, (_match, path: string, content: string) => {
      files.set(path, { path, content: stripFence(path, content.replace(/\r?\n$/, '')) })
      return ''
    })
    // A block with no end marker means the answer was cut off: applying it would truncate the file.
    .replace(/<<<FILE:[\s\S]*$/, '')
    .trim()

  return { text, files: [...files.values()] }
}

/** Some models wrap the content in a markdown fence despite the instructions; it must not end up inside the file. */
function stripFence(path: string, content: string): string {
  if (/\.mdx?$/i.test(path)) return content
  return /^\s*```[^\n]*\n([\s\S]*?)\r?\n?```\s*$/.exec(content)?.[1] ?? content
}

export const FILE_BLOCK_SYSTEM_INSTRUCTIONS = `When you create a new file or modify an existing one, NEVER show the code as a plain markdown code block. Instead, wrap the COMPLETE new content of the file exactly like this, with no markdown fences inside:
<<<FILE: relative/path/from/project/root.ext>>>
...entire new file content, not a diff or snippet...
<<<END_FILE>>>

You may emit multiple <<<FILE: ...>>> blocks for multiple files in one response. Always include the FULL resulting file content inside each block, never "// ...rest unchanged" placeholders. Any explanation or commentary goes as normal prose outside the blocks.`
