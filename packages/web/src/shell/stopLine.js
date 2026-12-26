// The line under the name of a place: where the visitor stands.
// Numbers only for what the shop says today.
import { city as findCity, place as findPlace } from '../lib/mapData'
import { langOf, t } from '../lib/words'

const STATES = {
  reserve: 'To reserve', preorder: 'Pre-order', soon: 'Coming soon', sold_out: 'Sold out',
}

const said = (english, values) => ({ text: t(english, values), lang: langOf(english) })

/** What the place is, when there is no record to name. */
function about(stop, map) {
  if (stop.kind === 'city') {
    const town = findCity(stop.id)
    return town ? { text: [town.country, town.period].filter(Boolean).join(', ') } : null
  }
  const genre = stop.kind === 'genre' && findPlace(stop.id)
  const family = genre && map?.families.find((f) => f.id === genre.family)
  return family ? { text: [family.name, genre.period].filter(Boolean).join(', ') } : null
}

/**
 * @param at { stop, index, row, track, loading, record, total, shop: { silent, off }, offers }
 * @returns { text, lang } or null
 */
export default function stopLine({ stop, row, record, track, index, loading, total, shop, offers, map }) {
  if (loading) return about(stop, map)
  if (track) {
    return said('The selection, {i} of {n}', { i: index - row.length + 1, n: stop.tracks.length })
  }
  // With nothing in stock, or a list that did not load, the place says what it is.
  if (!record) return index > 0 ? said('End of this visit') : row.length ? null : about(stop, map)

  if (shop.silent) return said('Record {i}', { i: index + 1 })
  const stateOf = (r) => offers[r.sku]?.state ?? r.state
  const state = stateOf(record)
  if (shop.off || stop.kind === 'list') {
    // The row holds a page of the list so far: a genre says how long the whole list is.
    const n = stop.kind === 'genre' ? Math.max(total ?? 0, row.length) : row.length
    return said('Record {i} of {n}', { i: index + 1, n })
  }
  if (state !== 'buy') {
    const reason = offers[record.sku]?.reason ?? record.reason
    return said(STATES[state] ?? (reason === 'held' ? 'Held right now' : 'Not available right now'))
  }
  if (stop.kind === 'city') {
    const town = findCity(stop.id)
    const slug = record.genres.find((g) => town?.genres.includes(g))
    const genre = slug && findPlace(slug)
    return genre ? said('{genre}, a sound of {city}', { genre: genre.name, city: town.name }) : null
  }
  const buyable = row.filter((r) => stateOf(r) === 'buy')
  // The total of the list, and what the shop has said since about the records of it here.
  const now = total + buyable.length - row.filter((r) => r.state === 'buy').length
  const n = stop.kind === 'genre' && now >= buyable.length ? now : buyable.length
  return said('Record {i} of {n} in stock', { i: buyable.indexOf(record) + 1, n })
}
