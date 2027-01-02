// The only writer of the address and of the history.
//
// Addresses: view=earth|planet, genre=slug, city=id, record=SKU, year=, lat,lng,zoom
// (Earth, after the visitor moved it), drift=1, #path=, #preview=KEY, #youtube-choice.
// Pages add nothing to the address: they live in history.state, which a reload restores.
import { useEffect } from 'react'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import useSceneStore from '../stores/useSceneStore'
import useShopStore from '../stores/useShopStore'
import { note } from '../lib/announce'
import { shopApi } from '../lib/shopApi'
import { t } from '../lib/words'
import { seen } from '../shop/seen'

const KEPT = ['view', 'year', 'stop', 'index', 'sku', 'page', 'from', 'depth', 'walk', 'y', 'strips', 'focus']
const WAIT = 300 // a slider, or typing, must not fill the history of Safari
const REFUSED = 2000 // Safari takes 100 writes in 10 s (in 30 s before version 17), Firefox 200, then refuses
const AGAIN = 5000 // while the shop has not been read yet

const snapshot = (state) => Object.fromEntries(KEPT.map((key) => [key, state[key]]))
const isOurs = (state) => Number.isInteger(state?.depth)

/** The path and query of a state. A SKU may hold spaces and / : # + & : always encoded. */
export function addressOf(state, { earth = null, auto = false, hash = '', pathname = '/' } = {}) {
  const { view, stop, index, sku, year } = state
  const query = []
  const add = (name, value) => query.push(`${name}=${encodeURIComponent(value)}`)
  if (['browse', 'radio'].includes(state.page?.name)) {
    add('tab', state.page.name)
    for (const key of ['genre', 'from', 'to', 'release', 'master', 'q', 'mode']) {
      if (state.page[key]) add(key, state.page[key])
    }
    return `${pathname}?${query.join('&')}${hash}`
  }
  if (view !== 'genres') add('view', view)
  if (stop?.kind === 'genre') add('genre', stop.id)
  if (stop?.kind === 'city') add('city', stop.id)
  const record = stop ? stop.skus[index] ?? (stop.skus.length ? null : sku) : null
  if (record) add('record', record)
  if (year) add('year', year)
  if (view === 'earth' && earth) {
    add('lat', earth.lat.toFixed(2))
    add('lng', earth.lng.toFixed(2))
    add('zoom', earth.zoom.toFixed(2))
  }
  if (auto) add('drift', 1)
  return `${pathname}${query.length ? `?${query.join('&')}` : ''}${hash}`
}

/** What an address asks for. Unknown values are ignored. */
export function readAddress({ search = '', hash = '' } = {}) {
  const params = new URLSearchParams(search)
  const number = (name) => (params.has(name) && Number.isFinite(+params.get(name)) ? +params.get(name) : null)
  const fragment = (name) => (hash.startsWith(`#${name}=`) ? hash.slice(name.length + 2) : null)
  const [lat, lng, zoom, year] = ['lat', 'lng', 'zoom', 'year'].map(number)
  const onEarth = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  const view = params.get('view')
  return {
    view: view === 'earth' || view === 'planet' ? view : 'genres',
    genre: params.get('genre') || null,
    city: params.get('city') || null,
    record: params.get('record') || null,
    year: year === null ? null : Math.round(year),
    earth: onEarth ? { lat, lng, zoom: Math.min(Math.max(zoom || 1, 0.2), 10) } : null,
    drift: params.get('drift') === '1',
    path: fragment('path'),
    preview: fragment('preview'),
  }
}

const later = (ms) => new Promise((done) => setTimeout(done, ms))

/** A file of the map, waited for: one that did not load can be asked again by the visitor. */
const waited = (load, name) => useStore.getState()[load]().then((data) => data ?? new Promise((done) => {
  const unfollow = useStore.subscribe((state) => {
    if (state[name]) { unfollow(); done(state[name]) }
  })
}))
const theMap = () => waited('loadMap', 'map')
const theCities = () => waited('loadCities', 'cities')

/**
 * A link to a record alone. The record that left the shop says so; while the shop
 * has not been read yet, it opens when the catalogue arrives.
 */
async function openRecord(sku, untouched) {
  let told = false
  for (;;) {
    const found = await shopApi.record(sku)
    if (!untouched()) return
    if (found.outcome !== 'refused') {
      const record = found.data?.record
      if (record) seen([record]) // the list made of it does not ask for it again
      const map = await useStore.getState().loadMap()
      const genre = map?.genres.find((g) => g.slug === record?.genres?.[0])
      if (!untouched()) return
      const title = genre?.name ?? record?.styles?.[0] ?? record?.title ?? t('Record')
      useStore.getState().open({ kind: 'list', id: 'record', title, skus: [sku] }, { push: false, sku })
      return
    }
    const status = await shopApi.status()
    if (!untouched()) return
    if (status.outcome === 'answer' && status.data.catalogue?.updated_at) {
      note(t('That record is no longer in the shop.'))
      return
    }
    if (!told) note(t('The shop is not answering, so no prices right now. The music still plays.'))
    told = true
    await later(AGAIN)
    if (!untouched()) return
  }
}

/** Open what the address names, once the data it needs is there. */
async function openAddress(asked, untouched) {
  const { open } = useStore.getState()
  if (asked.city) {
    const [, { cities }] = await Promise.all([theMap(), theCities()])
    const wanted = asked.city.toLowerCase()
    const found = cities.find((c) => c.id === asked.city || c.name.toLowerCase() === wanted)
    if (found) {
      if (untouched()) open({ kind: 'city', id: found.id }, { push: false, sku: asked.record })
      return
    }
  } else if (asked.genre) {
    const map = await theMap()
    const slug = map.moved?.[asked.genre] ?? asked.genre
    if (map.genres.some((g) => g.slug === slug)) {
      if (untouched()) open({ kind: 'genre', id: slug }, { push: false, sku: asked.record })
      return
    }
  }
  // An unknown place is ignored; the record named beside it still opens.
  if (asked.record && untouched()) await openRecord(asked.record, untouched)
}

const decoded = (text) => {
  try { return decodeURIComponent(text) } catch { return text }
}

let opening = Promise.resolve()
/** Ends once the place that the address names is open, or is known not to be here. */
export const opened = () => opening

/** Start following the store; returns the stop function. */
export function startHistory(win = window) {
  const { history, location } = win
  // "//x" is another site to the History API, which refuses it: the address is put right first.
  if (location.pathname.startsWith('//')) {
    history.replaceState(history.state, '', `${location.origin}${location.pathname.replace(/^\/+/, '/')}${location.search}${location.hash}`)
  }
  let pending = null // { timer, method }: a write that waits
  let goingHome = false

  const address = (state = useStore.getState()) => addressOf(state, {
    earth: useSceneStore.getState().earth,
    auto: usePlayerStore.getState().auto,
    hash: location.hash === '#youtube-choice' ? location.hash : '',
    pathname: location.pathname,
  })
  const drop = () => { clearTimeout(pending?.timer); pending = null }
  // A new entry that was refused is still owed: no later write takes its place.
  const owed = (method) => (pending?.method === 'pushState' ? 'pushState' : method)
  const later = (asked, wait) => {
    const method = owed(asked)
    clearTimeout(pending?.timer)
    pending = { method, timer: setTimeout(() => write(method), wait) }
  }
  const soon = () => later('replaceState', WAIT)
  const write = (asked, state = useStore.getState()) => {
    const method = owed(asked)
    drop()
    try {
      history[method](snapshot(state), '', address(state))
    } catch (error) {
      if (error.name !== 'SecurityError') throw error
      later(method, REFUSED) // the screen goes on, its address follows
    }
  }

  const asked = readAddress(location)
  const params = new URLSearchParams(location.search)
  const tab = params.get('tab')
  if (tab === 'radio' || tab === 'browse') {
    const page = { name: tab }
    if (tab === 'browse') {
      if (asked.genre) page.genre = asked.genre.slice(0, 100)
      if (params.get('q')) page.q = params.get('q').slice(0, 300)
      if (['all', 'available', 'listen'].includes(params.get('mode'))) page.mode = params.get('mode')
      for (const key of ['from', 'to', 'master', 'release']) {
        const value = Number(params.get(key))
        if (Number.isInteger(value) && value > 0 && value <= (['to', 'from'].includes(key) ? 2100 : 2147483647)) page[key] = value
      }
      if (page.from > page.to) [page.from, page.to] = [page.to, page.from]
    }
    Object.assign(asked, { page, genre: null, city: null, record: null, path: null })
  }
  if (asked.preview !== null) useShopStore.getState().setPreview(decoded(asked.preview))
  if (asked.drift) usePlayerStore.getState().setAuto(true)
  if (asked.earth) useSceneStore.setState({ earth: asked.earth })

  const reloaded = isOurs(history.state)
  if (reloaded) {
    useStore.setState({ ...history.state, restored: useStore.getState().restored + 1 })
  } else {
    useStore.setState({
      view: asked.city ? 'earth' : asked.view,
      year: asked.year,
      ...(asked.page && { page: asked.page }),
      ...(asked.path && { page: { name: 'walk', id: 'path', q: asked.path } }),
    })
  }
  // Written at once: the key of a preview leaves the address before anything else.
  // An address still to be opened stays as it is and is not yet an entry of ours: a
  // reload before the data arrives must open it again.
  let waiting = !reloaded && !!(asked.genre || asked.city || asked.record)
  if (waiting) {
    const hash = location.hash === '#youtube-choice' ? location.hash : ''
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`)
  } else {
    history.replaceState(snapshot(useStore.getState()), '', address())
  }

  let alive = true
  // A year the map has no word for is no year at all.
  if (asked.year !== null) {
    theMap().then(({ genres }) => {
      const years = genres.map((g) => g.year)
      const { year, setYear } = useStore.getState()
      if (alive && year === asked.year && (year < Math.min(...years) || year > Math.max(...years))) setYear(null)
    })
  }
  if (!reloaded) {
    const at = useStore.getState().nav.n
    // The visitor who has already moved keeps where they are.
    opening = openAddress(asked, () => alive && useStore.getState().nav.n === at)
      .then(() => {
        if (!alive || useStore.getState().nav.n !== at) return
        waiting = false
        write('replaceState')
      })
  }

  const unfollow = [
    useStore.subscribe((state, before) => {
      if (state.nav === before.nav) return
      const { mode, steps } = state.nav
      if (mode === 'keep' && waiting) return
      waiting = false
      // What still waits belongs to the entry that is being left.
      if (pending && (mode === 'push' || mode === 'back' || mode === 'home')) write('replaceState', before)
      if (mode === 'back') history.back()
      else if (mode === 'home' && steps > 0) {
        goingHome = true
        history.go(-steps)
      } else if (mode === 'push') write('pushState')
      else if (state.year !== before.year || state.page?.name === 'browse') soon()
      else if (state.page?.name === 'search' && before.page?.name === 'search' && state.page.q !== before.page.q) soon()
      else write('replaceState')
    }),
    usePlayerStore.subscribe((state, before) => { if (state.auto !== before.auto) write('replaceState') }),
    useSceneStore.subscribe((state, before) => { if (state.earth !== before.earth) write('replaceState') }),
  ]

  const popped = (event) => {
    if (goingHome) {
      goingHome = false
      write('replaceState') // the entry we landed on becomes the map
    } else if (isOurs(event.state)) {
      drop()
      // no `nav`: already in the history
      useStore.setState({ ...event.state, sound: false, restored: useStore.getState().restored + 1 })
      // Where the Earth stands does not go back with the entry: the address says what is on the screen.
      if (address() !== location.pathname + location.search + location.hash) write('replaceState')
    }
  }
  win.addEventListener('popstate', popped)
  // An address of ours pasted over an open page changes only what follows the #.
  const pasted = () => {
    const { preview, path } = readAddress(location)
    if (preview === null && path === null) return
    if (preview !== null) useShopStore.getState().setPreview(decoded(preview))
    write('replaceState') // the key leaves the address at once
    if (path !== null) useStore.getState().openPage({ name: 'walk', id: 'path', q: path })
  }
  win.addEventListener('hashchange', pasted)

  return () => {
    alive = false
    drop()
    unfollow.forEach((stop) => stop())
    win.removeEventListener('popstate', popped)
    win.removeEventListener('hashchange', pasted)
  }
}

let following = null

/** Begun by main.jsx before the first drawing: a shared address opens on its own screen. */
export function followAddress() { following ??= startHistory() }

export function useUrlState() {
  useEffect(() => {
    followAddress()
    return () => { following(); following = null }
  }, [])
}
