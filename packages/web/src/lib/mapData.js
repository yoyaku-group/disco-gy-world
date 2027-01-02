// The map, version 2: map.json, genres.json, cities.json.
// The data lives in useStore; these functions read it. Only places with records count
// as "with stock": `counts` is { slug: number of records that can be bought now }.
import { dataUrl } from './build'
import patientFetch from './patientFetch'
import { renew } from './renew'
import useStore from '../stores/useStore'
import { resolveWalk } from '../panels/walks'
import { firstLanguage, t } from './words'

const asked = new Map()

const GIVE_UP = 20_000

/** A file that starts to arrive and never ends counts as not loaded. */
async function read(name) {
  const given = new AbortController()
  const timer = setTimeout(() => given.abort(), GIVE_UP)
  try {
    const response = await patientFetch(dataUrl(name), { signal: given.signal })
    if (response.status === 404) renew()
    if (!response.ok) throw new Error(`${name}.json: ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

/** One request per file; a failed one can be asked again. */
export function fetchData(name) {
  if (!asked.has(name)) {
    asked.set(name, read(name).catch((error) => {
      asked.delete(name)
      throw error
    }))
  }
  return asked.get(name)
}

const french = new Map() // file: its English texts and their French

const askFrench = (name) => {
  if (!french.has(name)) {
    french.set(name, patientFetch(dataUrl(`fr-${name}`)).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .catch(() => { french.delete(name); return {} })) // the page then stays in English
  }
  return french.get(name)
}

/** The fields that are texts. The name of a record, an artist or a style stays as it is. */
const TEXTS = new Set(['text', 'why', 'reason', 'note', 'period', 'birthplace', 'country'])
const TITLED = new Set(['families', 'cities', 'walks'])

function told(value, texts, named) {
  if (Array.isArray(value)) return value.map((item) => told(item, texts, named))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, held] of Object.entries(value)) {
    const shown = TEXTS.has(key) || (named && (key === 'name' || key === 'title')) ? texts[held] : undefined
    out[key] = shown ?? told(held, texts, TITLED.has(key))
    if (shown && key === 'name') out.english = held
  }
  return out
}

/** The same file with its texts in the language of the page. */
export async function inLanguage(name, data, lang = firstLanguage()) {
  return lang === 'fr' ? told(data, await askFrench(name), false) : data
}

const genres = () => useStore.getState().map?.genres ?? []
const cities = () => useStore.getState().cities?.cities ?? []
const details = () => useStore.getState().details

/** A genre: what map.json holds, with what genres.json adds once it is there. */
export function place(slug) {
  const found = genres().find((g) => g.slug === slug)
  return found ? { ...found, ...details()?.genres[slug] } : null
}

/** A city, by id or by its old lowercase name. */
export function city(id) {
  return cities().find((c) => c.id === id)
    ?? cities().find((c) => (c.english ?? c.name).toLowerCase() === String(id).toLowerCase())
    ?? null
}

const stockOfCity = (c, counts) => c.genres.reduce((sum, slug) => sum + (counts[slug] ?? 0), 0)
const stockOf = ({ kind, id }, counts) =>
  (kind === 'city' ? stockOfCity(city(id) ?? { genres: [] }, counts) : counts[id] ?? 0)

/** Where "Start" goes: the first walk, at its first stop with a record. */
export function start(counts = {}) {
  const map = useStore.getState().map
  if (!map) return null
  if (map.start?.stops?.length) {
    const found = map.start.stops.findIndex((slug) => counts[slug] > 0)
    const i = Math.max(found, 0)
    return { slug: map.start.stops[i], walk: { id: map.start.walk, i } }
  }
  const slug = (genres().find((g) => counts[g.slug] > 0) ?? genres()[0])?.slug
  return slug ? { slug, walk: null } : null
}

/** "Take me anywhere": a genre with records, at random; any genre while no count is known. */
export function anywhere(counts = {}, random = Math.random) {
  const stocked = genres().filter((g) => counts[g.slug] > 0)
  const from = stocked.length ? stocked : genres()
  return from[Math.floor(random() * from.length)]?.slug ?? null
}

function fromGenre(stop) {
  const slug = stop.id
  const name = place(slug)?.name ?? slug
  const next = details()?.genres[slug]?.next
  if (next) {
    return next.map(({ to, kind, reason }) => ({
      kind: 'genre',
      id: to,
      reason: kind === 'after' ? reason
        : kind === 'before' ? t('Led to {genre}: {reason}', { genre: name, reason })
          : t('Nearby on the map'),
    }))
  }
  return (useStore.getState().map?.links ?? []).flatMap(({ from, to, year }) => {
    if (from === slug) return [{ kind: 'genre', id: to, reason: t('Grew out of {genre}, {year}', { genre: name, year }) }]
    if (to === slug) return [{ kind: 'genre', id: from, reason: t('Led to {genre}, {year}', { genre: name, year }) }]
    return []
  })
}

function fromCity(stop) {
  const here = city(stop.id)
  if (!here) return []
  const routes = (useStore.getState().cities?.routes ?? [])
    .filter((r) => r.from === here.id || r.to === here.id)
    .sort((a, b) => b.year - a.year)
    .map((r) => ({
      kind: 'city',
      id: r.from === here.id ? r.to : r.from,
      reason: `${place(r.genre)?.name ?? r.genre}, ${r.year}: ${r.reason}`,
    }))
  const sounds = here.genres.map((id) => ({
    kind: 'genre', id, reason: t('A sound of {city}', { city: here.name }),
  }))
  return [...routes, ...sounds]
}

/** For an artist, a label or a list: `stop.genres` holds those of its last record. */
function fromRecords(stop, counts) {
  const own = (stop.genres ?? []).map((id) => ({ kind: 'genre', id, reason: t('Where this record lives') }))
  const fullest = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]
  return fullest ? [...own, { kind: 'genre', id: fullest, reason: t('The fullest hill today') }] : own
}

/**
 * Where to go from a stop: [{ kind: 'genre'|'city', id, reason, walk }]. On a walk its
 * next stop comes first, with the `walk` that goes on; then the places with stock, those
 * not yet opened in this visit before the others: two places that lead to each other
 * would hold the visitor for ever.
 */
export function nextPlaces(stop, counts = {}) {
  const { walk, details: all, map, cities: ours, trail } = useStore.getState()
  const rows = stop.kind === 'genre' ? fromGenre(stop)
    : stop.kind === 'city' ? fromCity(stop)
      : fromRecords(stop, counts)
  const seen = new Set([`${stop.kind}:${stop.id}`])
  const known = ({ kind, id }) => (kind === 'city' ? city(id) : place(id))
    && !seen.has(`${kind}:${id}`) && seen.add(`${kind}:${id}`)

  const walked = walk && resolveWalk({ id: walk.id }, { details: all, map, cities: ours })
  const after = walked?.stops[walk.i + 1]
  const first = []
  if (after && known(after)) {
    const step = t('Stop {i} of {n}, {walk}', { i: walk.i + 2, n: walked.stops.length, walk: walked.title ?? t('A shared walk') })
    // Between two steps without a link the map has no reason to give: the note of the step says why.
    const pair = [walked.stops[walk.i].id, after.id]
    const linked = map.links.some(({ from, to }) => pair.includes(from) && pair.includes(to))
    first.push({
      kind: after.kind,
      id: after.id,
      reason: linked || !after.note ? step : `${step}: ${after.note}`,
      walk: { id: walk.id, i: walk.i + 1 },
    })
  }
  const been = new Map(trail.map(({ kind, id }, i) => [`${kind}:${id}`, i + 1]))
  const last = ({ kind, id }) => been.get(`${kind}:${id}`) ?? 0 // 0: not opened yet, else the longest ago first
  const stocked = (p) => stockOf(p, counts) > 0
  const others = rows.filter(known)
  if (!others.some((p) => stocked(p) && !last(p))) {
    others.push(...nearest(stop, Infinity, counts).filter((p) => !last(p)).filter(known).slice(0, 1))
  }
  return [...first, ...others.sort((a, b) => stocked(b) - stocked(a) || last(a) - last(b))]
}

const onSphere = (a, b) => {
  const r = Math.PI / 180
  return -(Math.sin(a.lat * r) * Math.sin(b.lat * r)
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((a.lng - b.lng) * r))
}
const onHills = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

/** The `n` closest places with records: hills by x and z, cities by latitude and longitude. */
export function nearest(stop, n, counts = {}) {
  const isCity = stop.kind === 'city'
  const here = isCity ? city(stop.id) : place(stop.id)
  if (!here) return []
  const distance = isCity ? onSphere : onHills
  return (isCity ? cities() : genres())
    .filter((p) => p !== here && (p.id ?? p.slug) !== stop.id)
    .filter((p) => (isCity ? stockOfCity(p, counts) : counts[p.slug]) > 0)
    .sort((a, b) => distance(here, a) - distance(here, b))
    .slice(0, n)
    .map((p) => (isCity
      ? { kind: 'city', id: p.id, reason: '' }
      : { kind: 'genre', id: p.slug, reason: t('Nearby on the map') }))
}
