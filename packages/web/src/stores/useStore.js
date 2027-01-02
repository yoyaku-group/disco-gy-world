// Navigation: the view, the open stop, the page over it, and the map.
//
// Three layers: the map with its home panel, a stop (an open place) and a page (a
// full list). Actions only change the state and say in `nav` how the change enters
// the history; hooks/useUrlState.js writes the address. Nothing else touches history.
import { create } from 'zustand'
import { city as findCity, fetchData, inLanguage, place as findPlace } from '../lib/mapData'
import { pulse } from '../lib/pulse'
import { firstLanguage, onLanguage, t } from '../lib/words'
import usePlayerStore from './usePlayerStore'

/** Names of the pages, and what the back button calls them. */
export const PAGES = {
  browse: 'Browse through time', radio: 'Radio', stock: 'In stock', search: 'Search', basket: 'Basket', place: 'List', places: 'All places',
  kept: 'Kept', walk: 'Walk', shops: 'Record shops', menu: 'Menu', keys: 'Keyboard',
}
const BAR_PAGES = ['stock', 'search', 'basket', 'browse', 'radio']
const TRAIL_KEY = 'world-trail'
const HEARD_KEY = 'world-heard'
const TRAIL_LENGTH = 50

function kept(key) {
  try {
    const list = JSON.parse(sessionStorage.getItem(key))
    return Array.isArray(list) ? list : []
  } catch {
    return [] // damaged or no storage counts as empty
  }
}

function keep(key, list) {
  try { sessionStorage.setItem(key, JSON.stringify(list)) } catch { /* for this page only */ }
  return list
}

/** A name the site gives a view, not one from the data: it has its French. */
export const isSiteName = (name) => ['Map', 'Kept records', 'Your walk', 'A shared walk'].includes(name) || Object.values(PAGES).includes(name)

/** The title of a full list, its h1. A place, a walk and a list of shops are named by their data. */
export function titleOfPage({ page, details }) {
  if (page.name === 'place') return findPlace(page.id)?.name ?? findCity(page.id)?.name ?? PAGES.place
  if (page.name === 'walk') {
    if (page.id === 'mine') return 'Your walk'
    if (page.id === 'path') return 'A shared walk'
    return details?.walks?.find((w) => w.id === page.id)?.title ?? PAGES.walk
  }
  if (page.name === 'shops') {
    const name = findCity(page.id)?.name
    return name ? t('Record shops near {city}', { city: name }) : PAGES.shops
  }
  if (page.name === 'kept') return 'Kept records'
  if (page.name === 'menu') return 'Disco World'
  return PAGES[page.name]
}

/** The back button names where it leads. */
export function nameOf(state) {
  const { page, stop } = state
  if (page?.name === 'place') return t('All in {place}', { place: titleOfPage(state) })
  if (page) return page.name === 'menu' ? PAGES.menu : titleOfPage(state)
  return stop ? stop.title || 'Record' : 'Map'
}

function titleOf({ kind, id }) {
  if (kind === 'genre') return findPlace(id)?.name ?? id
  if (kind === 'city') return findCity(id)?.name ?? id
  return id
}

/** The tracks of our selection for a place, in the shape of genres.json records. */
function selectionOf({ kind, id }) {
  const details = useStore.getState().details
  if (!details) return []
  if (kind === 'genre') return details.genres[id]?.records ?? []
  if (kind === 'city') return (findCity(id)?.genres ?? []).flatMap((slug) => details.genres[slug]?.records ?? [])
  return []
}

function walked(trail, { kind, id }) {
  const last = trail[trail.length - 1]
  if ((kind !== 'genre' && kind !== 'city') || (last?.kind === kind && last.id === id)) return trail
  return keep(TRAIL_KEY, [...trail, { kind, id }].slice(-TRAIL_LENGTH))
}

/** The `index` that asks for the end card, however many records the place holds. */
export const END = Number.MAX_SAFE_INTEGER

const rowLength = (stop) => stop.skus.length + (stop.sel ? stop.tracks.length : 0) + 1 // the end card

const atTop = { y: 0, strips: {}, focus: null }

const useStore = create((set, get) => {
  const enter = (mode, state, more) => set({ ...state, nav: { n: get().nav.n + 1, mode, ...more } })

  const load = (name, key) => async () => {
    if (get()[key]) return get()[key]
    try {
      const data = await inLanguage(name, await fetchData(name))
      set({ [key]: data, ...(key === 'map' && { mapError: false }) })
      return data
    } catch {
      if (key === 'map') set({ mapError: true })
      return null
    }
  }

  return {
    view: 'genres', // 'genres' | 'earth' (cities) | 'planet'
    // null | { kind: 'genre'|'city'|'artist'|'label'|'list'|'selection', id, title,
    //          skus: [] (records of the row), tracks: null|[], sel: false }
    stop: null,
    index: 0, // position in the row of the stop
    sku: null, // reference of the record in front, or asked by the address
    page: null, // null | { name (see PAGES), id?, q? }
    from: 'Map', // name of the back button
    depth: 0, // entries of this visit under the current one
    year: null,
    walk: null, // { id, i } while following a walk
    sound: false, // the opening asked for sound and the records have not arrived yet
    y: 0, // scroll of the stop or page
    strips: {}, // sideways scroll of each strip, by genre
    focus: null, // the control that opened the next step
    trail: kept(TRAIL_KEY), // [{ kind, id }] places opened in this visit
    heard: kept(HEARD_KEY), // [{ sku, title, artists, image }] records heard in this visit
    map: null, // map.json
    details: null, // genres.json
    cities: null, // cities.json
    mapError: false,
    nav: { n: 0, mode: 'replace' },
    restored: 0, // counts the states brought back by the history (Back, Forward, reload)

    loadMap: load('map', 'map'),
    loadDetails: load('genres', 'details'),
    loadCities: load('cities', 'cities'),

    /**
     * Open a place or a list. `sound` must be asked inside the tap. `push` forces a
     * new history entry, or forbids it; by default a place reached from a place
     * replaces it, and one reached from the map or a page is a new step. A city
     * shows on the Earth; a genre leaves the Earth for the hills. `index` is the
     * position in the row that stands in front; without it, the record `sku` when
     * the stop comes with its row.
     */
    open: (asked, { sound = false, sku = null, push, walk = null, index } = {}) => {
      const state = get()
      const entry = push ?? (!state.stop || !!state.page)
      const stop = {
        sel: false, tracks: null, skus: [], ...asked, title: asked.title ?? titleOf(asked),
      }
      if (sound) usePlayerStore.getState().unlock()
      const view = stop.kind === 'city' ? 'earth'
        : stop.kind === 'genre' && state.view === 'earth' ? 'genres' : state.view
      enter(entry ? 'push' : 'replace', {
        view,
        stop,
        page: null,
        index: index ?? Math.max(stop.skus.indexOf(sku), 0),
        sku,
        walk,
        sound,
        ...atTop,
        from: entry ? nameOf(state) : state.from,
        depth: entry ? state.depth + 1 : state.depth,
        trail: walked(state.trail, stop),
      })
      if (stop.kind === 'genre') pulse('genre_open')
    },

    /** The records of the open stop have arrived: they make the row. */
    setRow: (skus) => {
      const { stop, sku, index } = get()
      if (!stop || (stop.skus.length === skus.length && stop.skus.every((s, i) => s === skus[i]))) return
      const at = skus.indexOf(sku)
      const next = at >= 0 ? at : index === END ? END : Math.min(index, skus.length)
      enter('replace', { stop: { ...stop, skus }, index: next, sku: skus[next] ?? null })
    },

    soundDone: () => set({ sound: false }),

    /** Stand the selection of the place in the row and open its track `i`, in the same tap. */
    hearSelection: (i = 0) => {
      const { stop } = get()
      if (!stop) return
      const tracks = stop.tracks ?? selectionOf(stop)
      if (!tracks[i]) return
      enter('replace', {
        stop: { ...stop, tracks, sel: true }, index: stop.skus.length + i, sku: null,
      })
      usePlayerStore.getState().playVideo(tracks[i])
    },

    openPage: (page, { push = false } = {}) => {
      const state = get()
      const same = state.page?.name === page.name && state.page?.id === page.id
      const swap = same || (!push && BAR_PAGES.includes(state.page?.name) && BAR_PAGES.includes(page.name))
      enter(swap ? 'replace' : 'push', {
        page,
        sound: false,
        ...(!same && atTop),
        from: swap ? state.from : nameOf(state),
        depth: swap ? state.depth : state.depth + 1,
      })
    },

    /** One step back in the history; to the map when the visit started here. */
    back: () => (get().depth > 0 ? enter('back') : get().home()),

    home: () => {
      const steps = get().depth
      enter('home', {
        stop: null, page: null, walk: null, sku: null, index: 0, sound: false, depth: 0,
        from: 'Map', ...atTop,
      }, { steps })
    },

    /** Previous or next in the row; the last position is the end card. */
    step: (d) => {
      const { stop, index } = get()
      if (!stop) return
      const last = rowLength(stop) - 1
      const next = Math.min(Math.max(Math.min(index, last) + d, 0), last)
      if (next !== index && !(index === END && next === last)) enter('replace', { index: next, sku: stop.skus[next] ?? null, sound: false })
    },

    setView: (view) => enter('replace', { view, stop: null, page: null, walk: null, sku: null, index: 0 }),

    setYear: (year) => enter('replace', { year }),

    /**
     * What a reload or a Back must bring again: scrolls and focus. Written in the
     * entry of the history, without counting as a move of the visitor.
     */
    remember: ({ y = get().y, strips = get().strips, focus = get().focus }) =>
      set({ y, strips, focus, nav: { n: get().nav.n, mode: 'keep' } }),

    addHeard: ({ sku, title, artists, image }) => {
      const { heard } = get()
      if (heard.some((r) => r.sku === sku)) return
      set({ heard: keep(HEARD_KEY, [...heard, { sku, title, artists, image }]) })
    },
  }
})

// The texts already shown change with the language; what is open and where stays.
const FILES = { map: 'map', genres: 'details', cities: 'cities' }
onLanguage(async (lang) => {
  const files = Object.entries(FILES).filter(([, key]) => useStore.getState()[key])
  // Without a line, what is shown keeps its language.
  const shown = (await Promise.allSettled(files.map(async ([name, key]) => [key, await inLanguage(name, await fetchData(name), lang)])))
    .filter(({ status }) => status === 'fulfilled').map(({ value }) => value)
  if (firstLanguage() !== lang) return // changed again meanwhile
  useStore.setState(Object.fromEntries(shown))
  const { stop } = useStore.getState()
  if (stop?.kind === 'city') useStore.setState({ stop: { ...stop, title: titleOf(stop) } })
})

export default useStore
