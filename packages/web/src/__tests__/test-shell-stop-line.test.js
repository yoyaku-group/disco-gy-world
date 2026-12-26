// The line under the name of a place.
import { beforeAll, describe, expect, it } from 'vitest'
import stopLine from '../shell/stopLine'
import useStore from '../stores/useStore'
import * as data from './fixtures.js'

const meadow = data.map.genres.find((g) => g.slug === 'meadow')
const record = (sku, state = 'buy', more = {}) => ({ sku, state, genres: ['meadow'], ...more })
const row = [record('A'), record('B', 'sold_out'), record('C'), record('D', 'other', { reason: 'held' })]
const at = (over) => stopLine({
  stop: { kind: 'genre', id: 'meadow' }, row, record: row[0], index: 0, offers: {}, total: 9,
  shop: { silent: false, off: false }, map: data.map, ...over,
})?.text ?? null

beforeAll(() => useStore.setState({ map: data.map }))

describe('the line of a stop', () => {
  it('counts only the records that can be bought, with the total of the genre', () => {
    expect(at({})).toBe('Record 1 of 9 in stock')
    expect(at({ record: row[2], index: 2 })).toBe('Record 2 of 9 in stock')
    expect(at({ total: undefined })).toBe('Record 1 of 2 in stock')
    // One of them has just sold: the total of the list was read before.
    expect(at({ record: row[2], index: 2, offers: { A: { state: 'sold_out' } } })).toBe('Record 1 of 8 in stock')
  })

  it('says why a record cannot be bought, from the latest offer first', () => {
    expect(at({ record: row[1], index: 1 })).toBe('Sold out')
    expect(at({ record: row[3], index: 3 })).toBe('Held right now')
    expect(at({ offers: { A: { state: 'preorder' } } })).toBe('Pre-order')
  })

  it('gives no number of stock when the shop says nothing', () => {
    expect(at({ shop: { silent: true, off: false }, index: 2 })).toBe('Record 3')
  })

  it('says the length of the whole list of a genre when purchase is off, not of the page read so far', () => {
    const off = { shop: { silent: false, off: true } }
    expect(at(off)).toBe('Record 1 of 9')
    expect(at({ ...off, total: undefined })).toBe('Record 1 of 4')
    expect(at({ ...off, stop: { kind: 'city', id: 'portamber' } })).toBe('Record 1 of 4')
  })

  it('counts the selection and names the end', () => {
    const track = { artist: 'a', title: 'b' }
    expect(at({ record: undefined, track, index: 5, stop: { kind: 'genre', id: 'meadow', tracks: [track, track, track] } }))
      .toBe('The selection, 2 of 3')
    expect(at({ record: undefined, index: 4 })).toBe('End of this visit')
    expect(at({ record: undefined, index: 0 })).toBeNull()
  })

  it('names the family and the period while the records load', () => {
    const family = data.map.families.find((f) => f.id === meadow.family)
    expect(at({ loading: true })).toBe([family.name, meadow.period].filter(Boolean).join(', '))
  })

  it('says what the place is when it has no record to show', () => {
    const family = data.map.families.find((f) => f.id === meadow.family)
    const none = { row: [], record: undefined }
    expect(at(none)).toBe([family.name, meadow.period].filter(Boolean).join(', '))
    useStore.setState({ cities: data.cities })
    const town = data.cities.cities[0]
    expect(at({ ...none, stop: { kind: 'city', id: town.id } })).toBe([town.country, town.period].join(', '))
  })
})
