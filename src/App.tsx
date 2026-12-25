import { useEffect } from 'react'
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom'
import WelcomePage from '@/pages/WelcomePage'
import MainApp from '@/pages/MainApp'
import AppDialogs from '@/components/AppDialogs'
import { useSettingsStore } from '@/stores/settingsStore'
import { startModelAutoRefresh } from '@/stores/modelsStore'
import { loadConfig } from '@/services/ipc-client'
import { loadMonacoPane } from '@/lib/loadMonaco'

function AppRoutes() {
  const navigate = useNavigate()
  const loadFromConfig = useSettingsStore(s => s.loadFromConfig)
  const theme = useSettingsStore(s => s.theme)

  useEffect(() => {
    let disposed = false
    let stopRefresh: (() => void) | undefined
    loadConfig().then(result => {
      if (disposed) return
      if (result.success && result.config) {
        loadFromConfig(result.config)
        navigate('/editor')
      }
    }).catch(() => {
      // No config yet — stay on welcome
    }).finally(() => {
      if (disposed) return
      stopRefresh = startModelAutoRefresh()
      // The window stays hidden until the right first screen (welcome or editor) is in place.
      // Not requestAnimationFrame: a hidden window doesn't get any.
      setTimeout(() => {
        window.codegravity.windowReady()
        // The code editor is loaded ahead of the first file, once it no longer delays anything.
        setTimeout(() => void loadMonacoPane(), 400)
      })
    })
    return () => { disposed = true; stopRefresh?.() }
  }, [navigate, loadFromConfig])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  return (
    <Routes>
      <Route path="/" element={<WelcomePage />} />
      <Route path="/editor" element={<MainApp />} />
    </Routes>
  )
}

export default function App() {
  return (
    <MemoryRouter initialEntries={['/']}>
      <AppRoutes />
      <AppDialogs />
    </MemoryRouter>
  )
}
