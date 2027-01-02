import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addressOf, readAddress, startHistory } from '../hooks/useUrlState'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import useSceneStore from '../stores/useSceneStore'
import { useNote } from '../lib/announce'
import * as data from './fixtures'

const empty = useStore.getState()
const state = () => useStore.getState()
const stop = (kind, id, skus = []) => ({ view: 'genres', stop: { kind, id, skus }, index: 0, sku: null, year: null })

describe('addressOf', () => {
  it('is bare on the map', () => expect(addressOf({ view: 'genres', stop: null })).toBe('/'))

  it('names the view, the place and the record in front', () => {
    expect(addressOf(stop('genre', 'rise&drift', ['9/Z']))).toBe('/?genre=rise%26drift&record=9%2FZ')
    expect(addressOf({ ...stop('city', 'portamber'), view: 'earth' })).toBe('/?view=earth&city=portamber')
  })

  it('encodes a reference with spaces and signs', () => {
    expect(addressOf(stop('list', 'record', ['A B:#+&']))).toBe('/?record=A%20B%3A%23%2B%26')
  })

  it('names no record on the end card', () => {
    expect(addressOf({ ...stop('genre', 'meadow', ['a']), index: 1, sku: null })).toBe('/?genre=meadow')
  })

  it('writes the Earth only after it was moved, and "walk on by itself"', () => {
    const earth = { view: 'earth', stop: null, year: 1985 }
    expect(addressOf(earth)).toBe('/?view=earth&year=1985')
    expect(addressOf(earth, { earth: { lat: 1, lng: 2, zoom: 3 }, auto: true }))
      .toBe('/?view=earth&year=1985&lat=1.00&lng=2.00&zoom=3.00&drift=1')
  })
})

describe('readAddress', () => {
  it('reads what it knows and ignores the rest', () => {
    expect(readAddress({ search: '?view=moon&genre=meadow&record=9%2FZ&year=abc&drift=1&lat=4' }))
      .toEqual({ view: 'genres', genre: 'meadow', city: null, record: '9/Z', year: null, earth: null, drift: true, path: null, preview: null })
  })

  it('reads a shared walk and a preview key', () => {
    expect(readAddress({ hash: '#path=abc' }).path).toBe('abc')
    expect(readAddress({ hash: '#preview=k1' }).preview).toBe('k1')
  })
})

describe('the history', () => {
  let unfollow
  const address = () => window.location.pathname + window.location.search + window.location.hash
  const back = () => new Promise((done) => {
    window.addEventListener('popstate', () => setTimeout(done), { once: true })
    state().back()
  })
  const start = (at = '/', saved = null) => {
    window.history.replaceState(saved, '', at)
    unfollow = startHistory()
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    usePlayerStore.setState({ auto: false })
    useSceneStore.setState({ earth: null })
    useStore.setState({ ...empty, trail: [], map: data.map, details: data.details, cities: data.cities }, true)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204, json: async () => ({}) })))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    unfollow?.()
  })

  it('puts an address with two slashes right, which the history refuses', () => {
    start(`${window.location.origin}//genres-of?genre=meadow`)
    expect(address()).toBe('/genres-of?genre=meadow')
  })

  it('gives a place a step that Back closes', async () => {
    start()
    state().open({ kind: 'genre', id: 'meadow' })
    state().setRow(['a', 'b'])
    expect(address()).toBe('/?genre=meadow&record=a')
    state().step(1)
    expect(address()).toBe('/?genre=meadow&record=b')
    state().openPage({ name: 'basket' })
    expect(address()).toBe('/?genre=meadow&record=b') // a page adds nothing
    await back()
    expect(state()).toMatchObject({ page: null, index: 1, stop: { id: 'meadow' } })
    await back()
    expect(state()).toMatchObject({ stop: null, depth: 0 })
    expect(address()).toBe('/')
  })

  // Safari and Firefox refuse the writes of a visitor who goes fast.
  it('goes on when the browser refuses to write, and writes later', () => {
    vi.useFakeTimers()
    start()
    state().open({ kind: 'genre', id: 'meadow' })
    state().setRow(['a', 'b', 'c'])
    const refuse = () => { throw new DOMException('more than 100 times', 'SecurityError') }
    const pushed = vi.spyOn(window.history, 'pushState').mockImplementation(refuse)
    const replaced = vi.spyOn(window.history, 'replaceState').mockImplementation(refuse)
    const heard = vi.fn()
    const quiet = useStore.subscribe(heard) // after the history, as the screens are

    state().step(1)
    state().step(1)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(address()).toBe('/?genre=meadow&record=a')
    state().openPage({ name: 'basket' })
    state().remember({ y: 10 })
    pushed.mockRestore()
    replaced.mockRestore()

    const entries = window.history.length
    vi.advanceTimersByTime(2000)
    expect(address()).toBe('/?genre=meadow&record=c')
    expect(window.history.state).toMatchObject({ page: { name: 'basket' }, depth: 2, y: 10 })
    expect(window.history.length).toBe(entries + 1) // the step of the basket was still owed
    quiet()
  })

  it('goes home from several steps deep', async () => {
    start()
    state().open({ kind: 'genre', id: 'meadow' })
    state().openPage({ name: 'search' })
    const landed = new Promise((done) => window.addEventListener('popstate', () => setTimeout(done), { once: true }))
    state().home()
    await landed
    expect(state()).toMatchObject({ stop: null, page: null, depth: 0 })
    expect(address()).toBe('/')
  })

  it('says where the Earth stands after Back, not where it stood before', async () => {
    start('/?view=earth&lat=10.00&lng=10.00&zoom=1.00')
    state().open({ kind: 'genre', id: 'meadow' })
    useSceneStore.setState({ earth: { lat: 20, lng: 20, zoom: 1 } })
    await back()
    expect(state().stop).toBeNull()
    expect(address()).toBe('/?view=earth&lat=20.00&lng=20.00&zoom=1.00')
  })

  it('restores a reload from history.state', () => {
    const saved = { view: 'genres', depth: 2, index: 1, sku: 'b', page: { name: 'search', q: 'dub' }, stop: null, from: 'Map', y: 40 }
    start('/', saved)
    expect(state()).toMatchObject({ depth: 2, page: { name: 'search', q: 'dub' }, y: 40 })
  })

  it('keeps the year through a reload', () => {
    start('/?view=planet&year=1985')
    unfollow()
    useStore.setState({ ...empty, map: data.map }, true)
    unfollow = startHistory()
    expect(state()).toMatchObject({ view: 'planet', year: 1985 })
    expect(address()).toBe('/?view=planet&year=1985')
  })

  it('opens the genre of an old address, under its new name', async () => {
    start('/?genre=oldquay&record=ZZT001')
    await vi.waitFor(() => expect(state().stop).toMatchObject({ id: 'quayshuffle' }))
    expect(state().depth).toBe(0)
    await vi.waitFor(() => expect(address()).toBe('/?genre=quayshuffle&record=ZZT001'))
  })

  it('accepts an old city name and writes its id', async () => {
    start('/?city=Port%20Amber')
    await vi.waitFor(() => expect(address()).toBe('/?view=earth&city=portamber'))
  })

  it('ignores an unknown place', async () => {
    start('/?genre=nothing-here')
    await vi.waitFor(() => expect(address()).toBe('/'))
    expect(state().stop).toBeNull()
  })

  it('opens the address again when the page was reloaded before the data arrived', async () => {
    useStore.setState({ map: null })
    const answers = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise((done) => answers.push(done))))
    start('/?genre=meadow')
    unfollow()
    unfollow = startHistory()
    expect(address()).toBe('/?genre=meadow')
    answers.forEach((done) => done({ ok: true, status: 200, json: async () => data.map }))
    await vi.waitFor(() => expect(state().stop).toMatchObject({ id: 'meadow' }))
    expect(address()).toBe('/?genre=meadow')
  })

  const answering = (record, status) => vi.stubGlobal('fetch', vi.fn(async (url) => (
    url.startsWith('/api/shop/status') ? new Response(JSON.stringify(status)) : record())))
  const gone = () => new Response('{}', { status: 404 })

  it('says when a linked record left the shop, and stays on the map', async () => {
    answering(gone, { mode: 'on', catalogue: { updated_at: '2026-12-25T10:00:00Z' } })
    start('/?record=ZZT404')
    await vi.waitFor(() => expect(useNote.getState().note?.text).toBe('That record is no longer in the shop.'))
    await vi.waitFor(() => expect(address()).toBe('/'))
    expect(state().stop).toBeNull()
  })

  it('waits for the catalogue before it says anything about a record', async () => {
    vi.useFakeTimers()
    let read = false
    answering(
      () => (read ? new Response(JSON.stringify({ record: data.record(1) })) : gone()),
      { mode: 'on', catalogue: { updated_at: null } },
    )
    start('/?record=ZZT001')
    await vi.advanceTimersByTimeAsync(100)
    expect(useNote.getState().note?.text).toMatch(/^The shop is not answering/)
    expect(state().stop).toBeNull()
    expect(address()).toBe('/?record=ZZT001')
    read = true
    await vi.advanceTimersByTimeAsync(6000)
    expect(state().stop).toMatchObject({ kind: 'list', title: 'Meadow', skus: ['ZZT001'] })
    vi.useRealTimers()
  })

  it('opens a record named alone', async () => {
    start('/?record=9%2FZ')
    await vi.waitFor(() => expect(state().stop).toMatchObject({ kind: 'list', skus: ['9/Z'] }))
  })

  it('takes the preview key out of the address and keeps it', () => {
    start('/#preview=k1')
    expect(address()).toBe('/')
    expect(localStorage.getItem('world-preview-key')).toBe('k1')
  })
})
