// The site has moved on and this page has not: a part of it, or the map it asks for, is
// gone from the server. Then the page takes the new version at once, without asking: it
// cannot go on. Called when something did not arrive; does nothing when that has another
// cause (no network, a visitor who is leaving).

const BUILD = typeof __BUILD__ === 'undefined' ? 'dev' : __BUILD__ // eslint-disable-line no-undef

/** The page as the server gives it now. Asked past the service worker. */
const served = () => fetch(`/index.html?now=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })

/** Does the server give another version than this page? */
async function isOlder() {
  const answer = await served()
  return answer.ok && !(await answer.text()).includes(`map.json?v=${BUILD}"`)
}

/**
 * A browser remembers that a part of the page did not come and does not ask for it again.
 * Another load does; Safari's engine must have fetched the part by itself before.
 * Answers false, and loads nothing, while the site is out of reach.
 */
export async function loadAgain() {
  const answer = await served().catch(() => null)
  if (!answer?.ok) return false
  const parts = [...document.querySelectorAll('link[rel="modulepreload"]')]
  await Promise.allSettled(parts.map(async ({ href }) => (await fetch(href, { cache: 'reload', signal: AbortSignal.timeout(20_000) })).arrayBuffer()))
  window.location.reload()
  return true
}

/**
 * Loads the page again once the worker of the new version answers for it. An older kind of
 * worker takes over by itself; ours waits for the word. A page as old as the first visit has
 * no worker at all: nothing tells it of a change, so it follows the new one until it stands.
 */
export async function takeNew() {
  const workers = navigator.serviceWorker
  const registration = await workers?.getRegistration()
  const next = registration?.installing ?? registration?.waiting
  const load = () => window.location.reload()
  if (!next) return load()
  workers.addEventListener('controllerchange', load, { once: true })
  const go = () => {
    if (next.state === 'installed') next.postMessage({ type: 'SKIP_WAITING' })
    if (next.state === 'activated' && !workers.controller) load()
  }
  next.addEventListener('statechange', go)
  go()
}

export async function renew() {
  try {
    if (!(await isOlder())) return
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration?.active) {
      await registration.update().catch(() => {})
      if (registration.installing ?? registration.waiting) return await takeNew()
    }
    // Once only: if the page that comes is still an old one, another load changes nothing.
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') window.location.reload()
  } catch {
    // Not answered: the page says what is missing, and "Try again" asks again.
  }
}
