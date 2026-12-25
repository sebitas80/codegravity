/** Parses the JSON with comments and trailing commas that themes and snippets are written in. */
export function parseJsonc(text: string): any {
  const clean = text.replace(/("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? '')
  return JSON.parse(clean.replace(/("(?:[^"\\\n]|\\.)*")|,(?=\s*[}\]])/g, (_, string) => string ?? ''))
}
