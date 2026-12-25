// Maps a file extension to the shell command that runs it — powers Run Without Debugging /
// Start Debugging (see MenuBar.tsx). This is a plain "execute the file" runner, not a real
// step-through debugger (no breakpoints/watch/call stack) — building that would need a
// per-language Debug Adapter Protocol integration, a much larger separate feature.
const RUN_BY_EXT: Record<string, (absPath: string) => string> = {
  py: p => `python "${p}"`,
  pyw: p => `python "${p}"`,
  js: p => `node "${p}"`,
  mjs: p => `node "${p}"`,
  cjs: p => `node "${p}"`,
  ts: p => `npx tsx "${p}"`,
  mts: p => `npx tsx "${p}"`,
  sh: p => `bash "${p}"`,
  bash: p => `bash "${p}"`,
  ps1: p => `powershell -ExecutionPolicy Bypass -File "${p}"`,
  bat: p => `"${p}"`,
  cmd: p => `"${p}"`,
  php: p => `php "${p}"`,
  rb: p => `ruby "${p}"`,
  go: p => `go run "${p}"`,
  // Single-file source-code launch, no separate compile step needed (JEP 330, Java 11+).
  java: p => `java "${p}"`
}

/**
 * Python's pdb gives a genuinely interactive debugger straight in our terminal (breakpoints
 * via `b`, stepping via `n`/`s`/`c`, `p <expr>` to inspect) since it's a real PTY session —
 * so "Start Debugging" is actually meaningfully different from a plain run for Python.
 * Everything else falls back to the same command as a normal run.
 */
const DEBUG_BY_EXT: Record<string, (absPath: string) => string> = {
  py: p => `python -m pdb "${p}"`,
  pyw: p => `python -m pdb "${p}"`
}

function extOf(path: string): string {
  return path.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase() ?? ''
}

export function buildRunCommand(absPath: string, mode: 'run' | 'debug'): string | null {
  const ext = extOf(absPath)
  if (mode === 'debug' && DEBUG_BY_EXT[ext]) return DEBUG_BY_EXT[ext](absPath)
  return RUN_BY_EXT[ext]?.(absPath) ?? null
}
