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
import { t } from './lib/words'
import ErrorBoundary from './components/ErrorBoundary'
import { followAddress, opened } from './hooks/useUrlState'
import { note } from './lib/announce'
import { renew, takeNew } from './lib/renew'
import useShopStore from './stores/useShopStore'

// Stash the last unhandled error on window so prod crashes are diagnosable
// without source maps. Future ops can read `window.__lastError` in DevTools.
window.addEventListener('error', (e) => {
  window.__lastError = { message: e.message, stack: e.error?.stack, filename: e.filename, lineno: e.lineno }
})
window.addEventListener('unhandledrejection', (e) => {
  window.__lastUnhandledRejection = { reason: String(e.reason), stack: e.reason?.stack }
})

window.addEventListener('vite:preloadError', renew)

// The site until December 2026 kept data of Discogs on the device: nothing reads it any more.
for (const key of ['discoworld-discogs-cache', 'discoworld-favorites', 'discoworld-onboarded']) {
  try { localStorage.removeItem(key) } catch { /* nothing is kept here */ }
}

// A new version waits for the visitor's yes: nothing changes under their feet.
const isReady = () => note(t('A new version is ready.'), { label: t('Reload'), run: takeNew })
registerSW({
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return
    // A page of the first visit came before any worker: the next one does not wait for it,
    // and `onNeedRefresh` hears only of one that waits.
    registration.addEventListener('updatefound', () => {
      const next = registration.installing
      if (navigator.serviceWorker.controller || !registration.active) return
      next?.addEventListener('statechange', () => { if (next.state === 'activated') isReady() })
    })
    // Looking for a new version fails without the network: the next look will tell.
    const look = () => { registration.update().catch(() => {}) }
    look()
    setInterval(look, 60 * 60 * 1000)
  },
  onNeedRefresh: isReady,
})

// The first screen stands at once: there was nothing before it to rise from. The next ones
// rise again (--rise of styles/tokens.css).
const { style } = document.documentElement
style.setProperty('--rise', '0s')
for (const kind of ['pointerdown', 'keydown']) {
  window.addEventListener(kind, () => style.removeProperty('--rise'), { once: true, capture: true })
}

const draw = () => {
  useShopStore.getState().hearFirst()
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <ErrorBoundary name="Root">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
}

// A shared address, or a reload, draws its own screen, never the home page first. What it
// needs is nearly always here before the scripts; otherwise the home page stands meanwhile.
const LONGEST = 1000
followAddress()
Promise.race([opened(), new Promise((done) => setTimeout(done, LONGEST))]).then(draw, draw)
