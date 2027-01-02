import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/bitter/latin-600.css'
import '@fontsource/bitter/latin-700.css'
import '@fontsource/pt-sans/latin-400.css'
import '@fontsource/pt-sans/latin-700.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import './index.css'
import App from './App.tsx'
import { applyTheme, getSettings } from './core/settings'

// Apply the saved theme before first paint to avoid a flash of the wrong theme
const { theme } = getSettings()
applyTheme(theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
