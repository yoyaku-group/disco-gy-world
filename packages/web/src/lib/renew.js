// The site has moved on and this page has not: a part of it, or the map it asks for, is
// gone from the server. Then the page takes the new version at once, without asking: it
// cannot go on. Called when something did not arrive; does nothing when that has another
// cause (no network, a visitor who is leaving).

const BUILD = typeof __BUILD__ === 'undefined' ? 'dev' : __BUILD__ // eslint-disable-line no-undef

/** Does the server give another version than this page? Asked past the service worker. */
async function isOlder() {
  const answer = await fetch(`/index.html?now=${Date.now()}`, { cache: 'no-store' })
  return answer.ok && !(await answer.text()).includes(`map.json?v=${BUILD}"`)
}

export async function renew() {
  try {
    if (!(await isOlder())) return
    const workers = navigator.serviceWorker
    const registration = await workers?.getRegistration()
    if (registration?.active) {
      await registration.update().catch(() => {})
      const next = registration.installing ?? registration.waiting
      if (next) {
        // The page is loaded again once the new worker answers for it. An older kind of
        // worker takes over by itself; ours waits for the word.
        workers.addEventListener('controllerchange', () => window.location.reload(), { once: true })
        const go = () => { if (next.state === 'installed') next.postMessage({ type: 'SKIP_WAITING' }) }
        next.addEventListener('statechange', go)
        go()
        return
      }
    }
    // Once only: if the page that comes is still an old one, another load changes nothing.
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') window.location.reload()
  } catch {
    // Not answered: the page says what is missing, and "Try again" asks again.
  }
}
