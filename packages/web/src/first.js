// What the first screen needs from the shop, asked for while the app is still on its way.
// The built page loads this small file by itself (vite.config.js, `firstQuestions`); the app
// then takes each answer from here instead of asking again (lib/patientFetch.js).
import { heardFirst, pictureOf } from './shop/front'

const asked = new Map() // path: { answer, given, data }

function ask(path) {
  const given = new AbortController()
  const answer = fetch(path, { signal: given.signal })
  answer.catch(() => {}) // the app asks again, and says what is wrong
  asked.set(path, { answer, given })
  return answer
}

/** The answer already on its way for this path, once: the next question is a new one. */
export function early(path, signal) {
  const found = asked.get(path)
  if (!found) return undefined
  asked.delete(path)
  signal?.addEventListener('abort', () => found.given.abort())
  return found.answer
}

/** What has already arrived for this path, once, for a screen that can draw it at once. */
export function arrived(path) {
  const found = asked.get(path)
  if (!found || found.data === undefined) return undefined
  asked.delete(path)
  return found.data
}

/** The front sleeve is the largest thing on the screen: it comes beside the app, not after it. */
function show(record) {
  const href = record && pictureOf(record, true)
  if (href) document.head.append(Object.assign(document.createElement('link'), { rel: 'preload', as: 'image', href, fetchPriority: 'high' }))
}

/** `state` is that of the history: after a reload, a page may stand over the place. */
export function askFirst({ search }, state) {
  ask('/api/shop/status')
  ask('/api/shop/genres')
  const params = new URLSearchParams(search)
  const [city, genre, sku] = ['city', 'genre', 'record'].map((name) => params.get(name))
  if (city || state?.page || !(genre || sku)) return
  const path = genre
    ? `/api/shop/in-stock?${new URLSearchParams({ genre, state: 'buy', limit: 20 })}`
    : `/api/shop/record/${encodeURIComponent(sku)}`
  ask(path)
    .then((answer) => answer.clone().json())
    .then((data) => {
      const found = asked.get(path)
      if (found) found.data = data
      const { items, record } = data
      show(genre ? items.find((r) => r.sku === sku) ?? heardFirst(items)[0] : record)
    })
    .catch(() => {})
}

if (import.meta.env.PROD) askFirst(window.location, window.history.state)
