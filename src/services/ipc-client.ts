import type { AppConfig, ApiKeysExportFile, IpcResult } from '@/types'

export async function saveConfig(config: AppConfig): Promise<IpcResult> {
  return window.codegravity.saveConfig(config)
}

export async function loadConfig(): Promise<IpcResult<AppConfig>> {
  return window.codegravity.loadConfig()
}

export async function clearConfig(): Promise<IpcResult> {
  return window.codegravity.clearConfig()
}

export async function exportApiKeys(payload: ApiKeysExportFile) {
  return window.codegravity.exportApiKeys(payload)
}

export async function importApiKeys() {
  return window.codegravity.importApiKeys()
}

export async function selectFolder(): Promise<string | null> {
  const result = await window.codegravity.selectFolder()
  return result.success ? result.path : null
}
