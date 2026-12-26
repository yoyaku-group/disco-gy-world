import { beforeEach, describe, expect, it, vi } from 'vitest'
import useStore, { titleOfPage } from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import * as data from './fixtures'

const state = () => useStore.getState()
const empty = useStore.getState()

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) })))
  useStore.setState({ ...empty, trail: [], heard: [], map: data.map, details: data.details, cities: data.cities }, true)
})

const meadow = { kind: 'genre', id: 'meadow' }

describe('opening places', () => {
  it('is a new step from the map and takes the name of the place', () => {
    state().open(meadow)
    expect(state().stop).toMatchObject({ kind: 'genre', id: 'meadow', title: 'Meadow', sel: false, skus: [] })
    expect(state()).toMatchObject({ depth: 1, from: 'Map', nav: { mode: 'push' } })
  })

  it('replaces the step when reached from a place', () => {
    state().open(meadow)
    state().open({ kind: 'genre', id: 'birdtape' })
    expect(state()).toMatchObject({ depth: 1, from: 'Map', nav: { mode: 'replace' } })
  })

  it('is a new step from a page, which names the back button', () => {
    state().openPage({ name: 'search' })
    state().open(meadow)
    expect(state()).toMatchObject({ depth: 2, from: 'Search', page: null, nav: { mode: 'push' } })
  })

  it('writes the trail once per place, and counts the opening', () => {
    state().open(meadow)
    state().open(meadow)
    state().open({ kind: 'city', id: 'portamber' })
    expect(state().trail).toEqual([{ kind: 'genre', id: 'meadow' }, { kind: 'city', id: 'portamber' }])
    expect(JSON.parse(sessionStorage.getItem('world-trail'))).toEqual(state().trail)
    expect(fetch).toHaveBeenCalledWith('/api/pulse', expect.objectContaining({ body: '{"event":"genre_open"}' }))
  })

  it('puts the record asked for in front when the list comes with its row', () => {
    state().open({ kind: 'list', id: 'list', title: 'Newest', skus: ['a', 'b', 'c'] }, { sku: 'c' })
    expect(state()).toMatchObject({ index: 2, sku: 'c' })
    state().setRow(['a', 'b', 'c'])
    expect(state()).toMatchObject({ index: 2, sku: 'c' })
  })

  it('names the full list of a place after that place, whatever stop is under it', () => {
    state().open(meadow)
    state().openPage({ name: 'place', id: 'birdtape' })
    expect(titleOfPage(state())).toBe('Birdtape')
  })

  it('unlocks the sound inside the tap when sound is asked', () => {
    const unlock = vi.fn()
    usePlayerStore.setState({ unlock })
    state().open(meadow)
    expect(unlock).not.toHaveBeenCalled()
    state().open(meadow, { sound: true })
    expect(unlock).toHaveBeenCalledOnce()
    expect(state().sound).toBe(true)
  })
})

describe('the row of a stop', () => {
  beforeEach(() => {
    state().open(meadow, { sku: 'b' })
    state().setRow(['a', 'b', 'c'])
  })

  it('puts the record asked for in front', () => expect(state()).toMatchObject({ index: 1, sku: 'b' }))

  it('steps through the records and stops at the end card', () => {
    state().step(1)
    state().step(1)
    state().step(1)
    expect(state()).toMatchObject({ index: 3, sku: null, nav: { mode: 'replace' } })
  })

  it('does not step before the first', () => {
    state().step(-1)
    state().step(-1)
    expect(state().index).toBe(0)
  })

  it('stands our selection in the row and opens its track', () => {
    const playVideo = vi.fn()
    usePlayerStore.setState({ playVideo })
    state().hearSelection(1)
    expect(state().stop.tracks).toEqual(data.details.genres.meadow.records)
    expect(state()).toMatchObject({ index: 4, sku: null, stop: { sel: true } })
    expect(playVideo).toHaveBeenCalledWith(data.details.genres.meadow.records[1])
  })
})

describe('pages and views', () => {
  it('switches between the pages of the bar without a new step', () => {
    state().openPage({ name: 'stock' })
    state().openPage({ name: 'basket' })
    expect(state()).toMatchObject({ depth: 1, from: 'Map', nav: { mode: 'replace' } })
    state().openPage({ name: 'kept' })
    expect(state()).toMatchObject({ depth: 2, from: 'Basket', nav: { mode: 'push' } })
  })

  it('keeps the scroll while the words of the search change', () => {
    state().openPage({ name: 'search' })
    state().remember({ y: 120 })
    state().openPage({ name: 'search', q: 'dub' })
    expect(state()).toMatchObject({ y: 120, depth: 1, page: { q: 'dub' } })
  })

  it('keeps the place under a page', () => {
    state().open(meadow)
    state().openPage({ name: 'basket' })
    expect(state()).toMatchObject({ from: 'Meadow', stop: { id: 'meadow' } })
  })

  it('goes back through the history, or home when there is none', () => {
    state().open(meadow)
    state().back()
    expect(state().nav.mode).toBe('back')
    useStore.setState({ depth: 0 })
    state().back()
    expect(state()).toMatchObject({ stop: null, page: null, nav: { mode: 'home', steps: 0 } })
  })

  it('changes view over the map', () => {
    state().open(meadow)
    state().setView('earth')
    expect(state()).toMatchObject({ view: 'earth', stop: null, depth: 1, nav: { mode: 'replace' } })
  })
})

it('keeps each record heard once', () => {
  const heard = { sku: 'a', title: 'A', artists: ['X'], image: null }
  state().addHeard({ ...heard, price: null })
  state().addHeard(heard)
  expect(state().heard).toEqual([heard])
  expect(JSON.parse(sessionStorage.getItem('world-heard'))).toEqual([heard])
})

describe('loading the map', () => {
  it('says so when the map does not come, and can ask again', async () => {
    useStore.setState({ map: null })
    fetch.mockResolvedValueOnce({ ok: false, status: 500 })
    await state().loadMap()
    expect(state().mapError).toBe(true)
    fetch.mockResolvedValueOnce({ ok: true, json: async () => data.map })
    await state().loadMap()
    expect(state()).toMatchObject({ mapError: false, map: { meta: { version: 2 } } })
  })
})
