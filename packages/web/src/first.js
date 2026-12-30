// What the first screen needs, the map and what the shop says, asked for while the app is
// still on its way.
// The built page loads this small file by itself (vite.config.js, `firstQuestions`); the app
// then takes each answer from here instead of asking again (lib/patientFetch.js).
import { dataUrl } from './lib/build'
import { STOP_PAGE, heardFirst, pictureOf } from './shop/front'

// The former host remains available for legacy service workers and immutable assets.
if (window.location.hostname === 'world.yoyaku.io') {
  const target = new URL(window.location.href)
  target.hostname = 'disco.gy'
  window.location.replace(target.href)
}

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

/** What has already arrived for this path, for a screen that can draw it at once: it then says `taken`. */
export const arrived = (path) => asked.get(path)?.data
export const taken = (path) => { asked.delete(path) }

export const STATUS = '/api/shop/status'
export const GENRES = '/api/shop/genres'
export const rowPath = (genre) => `/api/shop/in-stock?${new URLSearchParams({ genre, state: 'buy', limit: STOP_PAGE })}`
export const recordPath = (sku) => `/api/shop/record/${encodeURIComponent(sku)}`

/** The front sleeve is the largest thing on the screen: it comes beside the app, not after it. */
function show(record) {
  const href = record && pictureOf(record, true)
  if (href) document.head.append(Object.assign(document.createElement('link'), { rel: 'preload', as: 'image', href, fetchPriority: 'high' }))
}

/** `state` is that of the history: after a reload, a page may stand over the place. */
export function askFirst({ search }, state) {
  ask(dataUrl('map'))
  read(STATUS)
  read(GENRES)
  const params = new URLSearchParams(search)
  const [city, genre, sku] = ['city', 'genre', 'record'].map((name) => params.get(name))
  if (city || state?.page) return
  // A shared record may stand far down its genre: both are asked at once.
  if (genre) read(rowPath(genre), ({ items }) => {
    const here = sku && items.find((r) => r.sku === sku)
    if (here) taken(recordPath(sku))
    if (here || !sku) show(here || heardFirst(items)[0])
  })
  if (sku) read(recordPath(sku), ({ record }) => show(record))
}

function read(path, then = () => {}) {
  ask(path)
    .then((answer) => answer.clone().json())
    .then((data) => {
      const found = asked.get(path)
      if (found) found.data = data
      then(data)
    })
    .catch(() => {})
}

if (import.meta.env.PROD) askFirst(window.location, window.history.state)
