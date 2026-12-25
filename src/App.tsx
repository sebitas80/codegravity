import { useEffect } from 'react'
import WelcomePage from '@/pages/WelcomePage'
import MainApp from '@/pages/MainApp'
import AppDialogs from '@/components/AppDialogs'
import ExtensionOverlays from '@/components/ExtensionOverlays'
import UpdateDialog from '@/components/UpdateDialog'
import { useSettingsStore } from '@/stores/settingsStore'
import { startModelAutoRefresh } from '@/stores/modelsStore'
import { startExtensions } from '@/stores/extensionsStore'
import { startUpdateChecks } from '@/stores/updateStore'
import { loadConfig } from '@/services/ipc-client'
import { loadMonacoPane } from '@/lib/loadMonaco'

export default function App() {
  const loadFromConfig = useSettingsStore(s => s.loadFromConfig)
  const isConfigured = useSettingsStore(s => s.isConfigured)
  const theme = useSettingsStore(s => s.theme)

  useEffect(() => {
    let disposed = false
    const stops: (() => void)[] = []
    loadConfig().then(result => {
      if (!disposed && result.success && result.config) loadFromConfig(result.config)
      return startExtensions()
    }).catch(() => {
      // No config yet — stay on welcome
    }).finally(() => {
      if (disposed) return
      stops.push(startModelAutoRefresh(), startUpdateChecks())
      // The window stays hidden until the right first screen (welcome or editor) is in place.
      // Not requestAnimationFrame: a hidden window doesn't get any.
      setTimeout(() => {
        window.codegravity.windowReady()
        // The code editor is loaded ahead of the first file, once it no longer delays anything.
        setTimeout(() => void loadMonacoPane(), 400)
      })
    })
    return () => { disposed = true; stops.forEach(stop => stop()) }
  }, [loadFromConfig])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <>
      {isConfigured ? <MainApp /> : <WelcomePage />}
      <ExtensionOverlays />
      <AppDialogs />
      <UpdateDialog />
    </>
  )
}
