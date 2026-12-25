const compiled = new Map<string, RegExp>()

/** Whether a path fits one of VS Code's patterns: "*.{a,b}", "src/**" and "[0-9]" among others. */
export function globMatches(pattern: string, path: string): boolean {
  let test = compiled.get(pattern)
  if (!test) {
    let depth = 0
    const source = pattern.replace(/\*\*\/|\*\*|\*|\?|\{|\}|,|\[!?[^\]]+\]|[.+^$()|\\]/g, part => {
      switch (part) {
        case '**/': return '(?:.*/)?'
        case '**': return '.*'
        case '*': return '[^/]*'
        case '?': return '[^/]'
        case '{': depth++; return '(?:'
        case '}': if (!depth) return '\\}'; depth--; return ')'
        case ',': return depth ? '|' : ','
        default: return part[0] === '[' ? part.replace('[!', '[^') : `\\${part}`
      }
    })
    try { test = new RegExp(`^${source}$`, 'i') } catch { test = /^$/ }
    compiled.set(pattern, test)
  }
  return test.test(path)
}
