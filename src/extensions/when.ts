import { create } from 'zustand'

/** The values that extensions' "when" conditions ask about. */
export const useContextStore = create<Record<string, unknown>>(() => ({
  isWindows: navigator.userAgent.includes('Windows'), isMac: navigator.userAgent.includes('Mac'), isLinux: navigator.userAgent.includes('Linux'), isWeb: false
}))

export function setContext(values: Record<string, unknown>) {
  const now = useContextStore.getState()
  if (Object.entries(values).some(([key, value]) => now[key] !== value)) useContextStore.setState(values)
}

type Test = (get: (key: string) => unknown) => boolean
const compiled = new Map<string, Test>()

/** VS Code's conditions: && || ! ( ) == != =~ < > in, not in. */
function compile(text: string): Test {
  const tokens = text.match(/\s*(\|\||&&|===?|!==?|=~|<=|>=|<(?!\w)|>|!|\(|\)|'[^']*'|"[^"]*"|\/(?:\\.|[^/\\])+\/[a-z]*|[^\s()!=&|<>~'"]+)/g)?.map(t => t.trim()) ?? []
  let at = 0
  const plain = (token = '') => token.replace(/^(['"])(.*)\1$/, '$2')
  const or = (): Test => { let left = and(); while (tokens[at] === '||') { at++; const a = left, b = and(); left = g => a(g) || b(g) } return left }
  const and = (): Test => { let left = not(); while (tokens[at] === '&&') { at++; const a = left, b = not(); left = g => a(g) && b(g) } return left }
  const not = (): Test => {
    if (tokens[at] === '!') { at++; const inner = not(); return g => !inner(g) }
    if (tokens[at] === '(') { at++; const inner = or(); at++; return inner }
    const key = plain(tokens[at++])
    const operator = tokens[at]
    if (/^([=!]==?|=~|<=?|>=?|in)$/.test(operator ?? '')) {
      at++
      const value = plain(tokens[at++])
      switch (operator) {
        case '==': case '===': return g => String(g(key) ?? '') === value || (value === 'true' && g(key) === true) || (value === 'false' && !g(key))
        case '!=': case '!==': return g => String(g(key) ?? '') !== value
        case '=~': { const [, source, flags] = /^\/(.*)\/([a-z]*)$/s.exec(value) ?? [, value, '']; const regex = new RegExp(source!, flags); return g => regex.test(String(g(key) ?? '')) }
        case 'in': return g => contains(g(value), g(key))
        case '<': return g => Number(g(key)) < Number(value)
        case '<=': return g => Number(g(key)) <= Number(value)
        case '>': return g => Number(g(key)) > Number(value)
        default: return g => Number(g(key)) >= Number(value)
      }
    }
    if (operator === 'not' && tokens[at + 1] === 'in') { at += 2; const list = plain(tokens[at++]); return g => !contains(g(list), g(key)) }
    if (key === 'true' || key === 'false') return () => key === 'true'
    return g => !!g(key)
  }
  return or()
}

function contains(list: unknown, item: unknown): boolean {
  if (Array.isArray(list)) return list.some(x => String(x).toLowerCase() === String(item).toLowerCase())
  return !!list && typeof list === 'object' && String(item) in list
}

/** `extra` are values that only hold in that place, such as `view`. A condition that can't be read is not met. */
export function matches(when: string | undefined, extra: Record<string, unknown> = {}): boolean {
  if (!when) return true
  let test = compiled.get(when)
  if (!test) {
    try { test = compile(when) } catch { test = () => false }
    compiled.set(when, test)
  }
  const context = useContextStore.getState()
  return test(key => key in extra ? extra[key] : context[key])
}
