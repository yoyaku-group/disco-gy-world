// The walks as the site shows them: ours (genres.json), the visitor's own (the trail
// of this visit) and a shared one (the code of /#path=).
import { deserializePath, serializePath } from '../lib/pathSerializer'

export const MINE = 'mine'
export const SHARED = 'path' // page.id of a shared walk; its walk.id is "path:<code>"
const CITY = '@'

const codeIn = ({ id, q }) => (id === SHARED ? q ?? '' : id.startsWith(`${SHARED}:`) ? id.slice(5) : null)

const unique = (stops) => [...new Map(stops.map((s) => [`${s.kind}:${s.id}`, s])).values()]

/** Is this one of our cities needed to show the walk asked by the page? */
export function needsCities(asked, trail) {
  if (asked.id === MINE) return trail.some((s) => s.kind === 'city')
  const code = codeIn(asked)
  return code !== null && !!deserializePath(code)?.waypoints.some((w) => w.slug.startsWith(CITY))
}

/**
 * The walk asked by { id, q }: { id, title, text, stops: [{ kind, id, note }], mine,
 * shared, curated }. `undefined` while the data it needs is not there, `null` when
 * there is no such walk. Only places of the map are kept, and nothing written in a
 * shared address is ever shown.
 */
export function resolveWalk(asked, { details, map, cities, trail = [] }) {
  if (!map) return undefined
  const genre = (slug) => {
    const known = map.moved?.[slug] ?? slug
    return map.genres.some((g) => g.slug === known) ? known : null
  }
  const stopOf = (kind, id) => {
    if (kind === 'city') return cities?.cities.some((c) => c.id === id) ? { kind, id, note: '' } : null
    const slug = genre(id)
    return slug ? { kind: 'genre', id: slug, note: '' } : null
  }

  if (asked.id === MINE) {
    if (needsCities(asked, trail) && !cities) return undefined
    return { id: MINE, mine: true, stops: unique(trail.map((s) => stopOf(s.kind, s.id)).filter(Boolean)) }
  }

  if (!details) return undefined
  // One of ours keeps every stop: its numbers are the ones "Where next?" counts.
  const ours = (id) => {
    const walk = details.walks?.find((w) => w.id === id)
    return walk && {
      id: walk.id,
      curated: true,
      title: walk.title,
      text: walk.text,
      stops: walk.stops.map((s) => ({ kind: 'genre', id: s.genre, note: s.note ?? '' })),
    }
  }

  const code = codeIn(asked)
  if (code === null) return ours(asked.id) || null
  const read = deserializePath(code)
  if (!read) return null
  // The title of a code we write is the reference of one of our walks, or empty.
  const known = ours(read.title)
  if (known) return known
  if (needsCities(asked, trail) && !cities) return undefined
  const stops = read.waypoints
    .map(({ slug }) => (slug.startsWith(CITY) ? stopOf('city', slug.slice(1)) : stopOf('genre', slug)))
    .filter(Boolean)
  return stops.length ? { id: `${SHARED}:${code}`, shared: true, code, stops } : null
}

/** The code that makes this walk again on another device. */
export function codeOf(walk) {
  return serializePath({
    title: walk.curated ? walk.id : '',
    description: '',
    waypoints: walk.stops.map(({ kind, id }) => ({ slug: kind === 'city' ? `${CITY}${id}` : id, note: '' })),
  })
}

/** Records that can be bought now at a stop of a walk. */
export function stockOf({ kind, id }, counts, cities) {
  if (kind !== 'city') return counts[id] ?? 0
  const city = cities?.cities.find((c) => c.id === id)
  return (city?.genres ?? []).reduce((sum, slug) => sum + (counts[slug] ?? 0), 0)
}

/** "Start this walk": its first stop with a record, else its first stop. */
export function startIndex(walk, counts, cities) {
  return Math.max(counts ? walk.stops.findIndex((s) => stockOf(s, counts, cities) > 0) : 0, 0)
}
