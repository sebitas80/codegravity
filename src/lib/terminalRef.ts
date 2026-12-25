// Terminal.tsx is always mounted (per CenterArea's design — it never unmounts when hidden/
// moved, so its PTY session survives), so a single module-level id is enough to reach "the"
// active terminal from elsewhere (Run/Debug, keyboard shortcuts) without prop-drilling.
let activeSessionId: string | null = null

export function setActiveTerminalId(id: string | null) {
  activeSessionId = id
}

/** Writes `command` followed by Enter into the active terminal session, as if the user typed it. */
export function runInTerminal(command: string) {
  if (!activeSessionId) return
  window.codegravity.terminalWrite(activeSessionId, command + '\r')
}
