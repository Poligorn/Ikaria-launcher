import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
// Bundled (offline) fonts: Tektur for display/headings, Golos Text for body text.
import '@fontsource-variable/tektur/wght.css'
import '@fontsource-variable/golos-text/wght.css'
import './styles/global.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
