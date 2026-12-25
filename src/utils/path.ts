// Renderer-side path helpers — the renderer has no direct access to Node's `path` module,
// and paths in this app can carry either separator (values built in the main process use the
// OS-native one, `/` shows up in a few renderer-side constructions), so these stay agnostic.

export function dirname(p: string): string {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  if (idx === -1) return ''
  // Keep the separator at a disk root: "J:" means "current folder of drive J", not "J:\".
  return idx === 0 || p[idx - 1] === ':' ? p.slice(0, idx + 1) : p.slice(0, idx)
}

export function basename(p: string): string {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx === -1 ? p : p.slice(idx + 1)
}

/** Joins using the separator `dir` already uses, so the result is spelled like the paths the main process returns (tabs are matched by exact path). */
export function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') || /^[a-zA-Z]:/.test(dir) ? '\\' : '/'
  const tail = sep === '\\' ? name.replace(/\//g, '\\') : name
  return dir.replace(/[\\/]+$/, '') + sep + tail.replace(/^[\\/]+/, '')
}

/**
 * Normalizes a path proposed by the AI to a workspace-relative, forward-slash one, or returns
 * null when it points outside the workspace ("../other", "C:\\Windows\\...").
 */
export function toWorkspaceRelative(root: string, path: string): string | null {
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  let rel = path.trim().replace(/\\/g, '/')
  if (rel.toLowerCase().startsWith(normRoot.toLowerCase() + '/')) rel = rel.slice(normRoot.length + 1)
  else if (/^[a-zA-Z]:/.test(rel)) return null

  const out: string[] = []
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') { out.push(part); continue }
    if (out.length === 0) return null
    out.pop()
  }
  return out.length > 0 ? out.join('/') : null
}

/** Strips `root` off `absPath`, returning a forward-slash relative path — or '' if `absPath` isn't under `root`. */
export function relativeTo(root: string, absPath: string): string {
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const normAbs = absPath.replace(/\\/g, '/')
  return normAbs.startsWith(normRoot + '/') ? normAbs.slice(normRoot.length + 1) : ''
}
