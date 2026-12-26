// Owner: lot 1 (shell).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './styles/tokens.css'
import './styles/base.css'
import './shell/shell.css'
import './shop/shop.css'
import './player/player.css'
import './panels/panels.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary'
import { note } from './lib/announce'

// Stash the last unhandled error on window so prod crashes are diagnosable
// without source maps. Future ops can read `window.__lastError` in DevTools.
window.addEventListener('error', (e) => {
  window.__lastError = { message: e.message, stack: e.error?.stack, filename: e.filename, lineno: e.lineno }
})
window.addEventListener('unhandledrejection', (e) => {
  window.__lastUnhandledRejection = { reason: String(e.reason), stack: e.reason?.stack }
})

// A part did not arrive. Load the page again, once, only if the server now has a
// newer build. Not without the network, and not when the visitor is leaving: Safari
// cancels what is on its way, and a new load would keep them here.
window.addEventListener('vite:preloadError', () => {
  if (performance.getEntriesByType('navigation')[0]?.type === 'reload') return
  fetch('/index.html', { cache: 'no-store' })
    .then((answer) => (answer.ok ? answer.text() : ''))
    .then((page) => {
      if (page && !page.includes(new URL(import.meta.url).pathname)) window.location.reload()
    })
    .catch(() => {})
})

// A new version waits for the visitor's yes: nothing changes under their feet.
const updateSW = registerSW({
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return
    // Looking for a new version fails without the network: the next look will tell.
    const look = () => { registration.update().catch(() => {}) }
    look()
    setInterval(look, 60 * 60 * 1000)
  },
  onNeedRefresh() {
    note('A new version is ready.', { label: 'Reload', run: () => updateSW(true) })
  },
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary name="Root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
