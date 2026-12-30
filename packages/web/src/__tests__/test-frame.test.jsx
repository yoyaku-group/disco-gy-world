// Every part of every lot is mounted in its place.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import usePlayerStore from '../stores/usePlayerStore'
import useSceneStore from '../stores/useSceneStore'
import { setLang } from '../lib/words'
import { STOP_PAGE } from '../shop/records'
import { forgetSeen } from '../shop/seen'
import * as data from './fixtures'

const empty = useStore.getState()
const records = [data.record(1), data.record(2)]
const answers = {
  '/data/map.json': data.map,
  '/data/genres.json': data.details,
  '/data/cities.json': data.cities,
  '/api/shop/status': { mode: 'on', catalogue: { on_sale: 2, stale: false, updated_at: '2026-12-25T10:00:00Z' } },
  '/api/shop/genres': { mode: 'on', counts: { meadow: 2 }, unplaced: 0 },
  '/api/shop/in-stock': { total: 2, items: records },
  '/api/shop/live': { mode: 'on', handoff: 'https://shop.invalid/?world_add=', items: records.map(({ id, sku, state, price }) => ({ id, sku, state, price, reason: null })) },
  '/api/search': { records },
}
const parts = () => new Set([...document.querySelectorAll('[data-part]')].map((e) => e.dataset.part))
// The first mount also loads the 3D code: more than the default second on a busy machine.
const shows = async (...names) => {
  await vi.waitFor(() => {
    for (const name of names) expect(parts(), name).toContain(name)
  }, { timeout: 4000 })
}
const go = (run) => act(async () => { run(useStore.getState()) })

beforeEach(() => {
  localStorage.clear()
  forgetSeen()
  window.history.replaceState(null, '', '/')
  useStore.setState({ ...empty, trail: [], heard: [] }, true)
  useSceneStore.setState({ status: 'loading', firstFrame: false })
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  HTMLCanvasElement.prototype.getContext = () => ({ getExtension: () => null })
  vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(answers[url.split('?')[0]] ?? {}))))
})
const size = [window.innerWidth, window.innerHeight]
afterEach(() => {
  ;[window.innerWidth, window.innerHeight] = size
  cleanup()
  setLang('en')
  useShopStore.setState({ counts: {}, total: null, mode: 'off' })
  vi.unstubAllGlobals()
})

describe('the frame', () => {
  it('mounts the home over the map', async () => {
    render(<App />)
    await shows('TopBar', 'HomePanel', 'MapButtons', 'ViewSwitch', 'WorldCanvas', 'BottomBar', 'SiteLinks')
  })

  it('keeps to "The map did not load.", however long the wait', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // As the store does when map.json cannot be read.
    useStore.setState({ loadMap: async () => useStore.setState({ mapError: true }) })
    render(<App />)
    await shows('HomePanel', 'WorldCanvas')
    await act(() => vi.advanceTimersByTimeAsync(31_000))
    expect(useSceneStore.getState().status).toBe('loading')
    expect(parts()).not.toContain('FlatMap')
    expect(parts()).not.toContain('SceneNote')
    vi.useRealTimers()
  })

  it('names the records of a search once', async () => {
    render(<App />)
    await go((s) => s.openPage({ name: 'search', q: 'nora' }))
    await vi.waitFor(() => expect(parts()).toContain('RecordRow'), { timeout: 4000 })
    const titles = [...document.querySelectorAll('[data-part="SearchPage"] :is(h2, h3)')].map((h) => h.textContent)
    expect(titles.filter((t) => t === 'Records at YOYAKU')).toHaveLength(1)
  })

  it('claims no stock of a label while the shop layer is off', async () => {
    const off = { ...answers, '/api/shop/status': { ...answers['/api/shop/status'], mode: 'off' } }
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(off[url.split('?')[0]] ?? {}))))
    useShopStore.setState({ mode: 'on' })
    render(<App />)
    await go((s) => s.openPage({ name: 'search', q: 'quiet' }))
    const page = () => document.querySelector('[data-part="SearchPage"]').textContent
    await vi.waitFor(() => expect(page()).toContain('Labels'), { timeout: 4000 })
    await vi.waitFor(() => expect(useShopStore.getState().mode).toBe('off'))
    expect(page()).not.toContain('In stock')
  })

  it('promises no sound for a genre without a record while purchase is off', async () => {
    const off = { ...answers, '/api/shop/status': { ...answers['/api/shop/status'], mode: 'off' }, '/api/search': { records: [] } }
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(off[url.split('?')[0]] ?? {}))))
    render(<App />)
    await vi.waitFor(() => expect(useShopStore.getState().counts).toEqual({ meadow: 2 }), { timeout: 4000 })
    const button = () => document.querySelector('[data-key="go-there"]')?.textContent
    await go((s) => s.openPage({ name: 'search', q: 'salt disco' }))
    await vi.waitFor(() => expect(button()).toBe('Go there'), { timeout: 4000 })
    await go((s) => s.openPage({ name: 'search', q: 'meadow' }))
    await vi.waitFor(() => expect(button()).toBe('Go there and listen'))
  })

  it('offers the place behind a misspelled word, beside the near titles of the shop', async () => {
    render(<App />)
    const page = () => document.querySelector('[data-part="SearchPage"]').textContent
    // The shop answers "meadwo" with near titles, here two records that do not hold the word.
    await go((s) => s.openPage({ name: 'search', q: 'meadwo' }))
    await vi.waitFor(() => expect(page()).toContain('Nothing is spelled “meadwo”. Closest matches:'), { timeout: 4000 })
    expect(document.querySelector('.search-best h2').textContent).toContain('Meadow')
    expect(page()).toContain('Record 1')
    // Words that a record holds are spelled right, wherever they stand.
    await go((s) => s.openPage({ name: 'search', q: 'plume quiet' }))
    await vi.waitFor(() => expect(page()).toContain('Record 1'))
    expect(page()).not.toContain('Closest matches')
  })

  it('mounts the flat map when the browser cannot draw', async () => {
    HTMLCanvasElement.prototype.getContext = () => null
    render(<App />)
    await shows('FlatMap', 'HomePanel')
    await vi.waitFor(() => expect(parts()).not.toContain('WorldCanvas'))
  })

  it('mounts the parts of a record in a stop, without the bottom bar on a phone', async () => {
    window.innerWidth = 390
    window.innerHeight = 844
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    await shows(
      'Stop', 'RecordSleeve', 'RecordSheet', 'RecordDock', 'PriceLine', 'StopNav', 'PlayButton',
      'KeepButton', 'TrackLine', 'TrackList', 'ShareButton', 'SiteLinks',
    )
    expect(parts()).not.toContain('PlaceText')
    fireEvent.click(document.querySelector('.about-line'))
    await shows('PlaceText')
    expect(parts()).not.toContain('BottomBar')
    expect(useStore.getState().stop.skus).toEqual(['ZZT001', 'ZZT002'])
    await go((s) => { s.step(1); s.step(1) })
    await shows('WhereNext')
    // The end card is a view of its own: it ends with the site links too.
    expect(document.querySelector('[data-front] [data-part="WhereNext"] [data-part="SiteLinks"]')).not.toBeNull()
  })

  it('opens the next place with sound while an excerpt is still on its way', async () => {
    window.innerWidth = 390
    window.innerHeight = 844
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    await shows('Stop', 'WhereNext')
    await go((s) => { s.step(1); s.step(1) })
    const open = vi.fn()
    useStore.setState({ open })
    usePlayerStore.setState({ status: 'loading' })
    fireEvent.click(document.querySelector('[data-part="StopNav"] [data-key="next"]'))
    expect(open).toHaveBeenCalledWith(expect.anything(), { sound: true, walk: null })
    usePlayerStore.setState({ status: 'off' })
  })

  it('lets Next wait for the records of a place, and names no other place meanwhile', async () => {
    let answer
    const list = new Promise((resolve) => { answer = resolve })
    const first = Array.from({ length: STOP_PAGE }, (_, i) => data.record(i + 1))
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const [path, query] = url.split('?')
      if (path !== '/api/shop/in-stock') return new Response(JSON.stringify(answers[path] ?? {}))
      if (query.includes('cursor')) return new Promise(() => {}) // the next page never comes
      await list
      return new Response(JSON.stringify({ total: first.length + 1, items: first, next: 'more' }))
    }))
    const next = () => document.querySelector('[data-part="StopNav"] [data-key="next"]')
    const line = () => document.querySelector('.stop-line').textContent
    const waits = () => {
      expect(next().textContent).toBe('Next')
      expect(next().getAttribute('aria-disabled')).toBe('true')
    }
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow' }))
    await shows('Stop')
    const about = line()
    waits()
    fireEvent.click(next())
    expect(useStore.getState().stop.id).toBe('meadow')

    await act(async () => answer())
    await shows('RecordSheet')
    expect(next().getAttribute('aria-disabled')).toBe('false')
    await go((s) => first.forEach(() => s.step(1)))
    waits()
    expect(line()).toContain(about) // one record is still to come: not the end of the visit
  })

  it('says the end of the visit, and the record again on the way back', async () => {
    const said = () => document.querySelector('body > [role="status"].sr').textContent
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    await shows('RecordSheet')
    await go((s) => s.step(1))
    expect(said()).toContain('Record 2')
    await go((s) => s.step(1))
    expect(said()).toBe('End of this visit')
    await go((s) => s.step(-1))
    expect(said()).toContain('Record 2')
  })

  it('keeps the bar beside an open place on a computer', async () => {
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    await shows('Stop', 'BottomBar')
  })

  it('mounts the parts of a track of our selection', async () => {
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    await go((s) => s.loadDetails())
    await go((s) => s.hearSelection(0))
    await shows('SelectionSleeve', 'SelectionSheet', 'SelectionDock', 'PlaceText')
  })

  it('says "See all", the page and the way back in French on a French visit', async () => {
    setLang('fr')
    render(<App />)
    await go((s) => s.open({ kind: 'genre', id: 'meadow', title: 'Meadow' }))
    const seeAll = () => document.querySelector('[data-key="see-all"]')
    await vi.waitFor(() => expect(seeAll()?.textContent).toBe('Tout voir'), { timeout: 4000 })
    expect(seeAll().lang).toBe('fr')

    await go((s) => s.openPage({ name: 'basket' }))
    await vi.waitFor(() => expect(document.querySelector('.layer-page h1')?.textContent).toBe('Panier'))

    await go((s) => s.home())
    await go((s) => s.openPage({ name: 'places' }))
    await vi.waitFor(() => expect(document.querySelector('[data-key="back"]')?.textContent).toBe('Carte'))
  })

  it('says nothing under the records of a city before it knows them', async () => {
    let answer
    const counts = new Promise((resolve) => { answer = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const [path] = url.split('?')
      if (path === '/api/shop/genres') await counts
      return new Response(JSON.stringify(answers[path] ?? {}))
    }))
    useShopStore.setState({ counted: null, failed: false })
    render(<App />)
    await go((s) => s.openPage({ name: 'place', id: data.cities.cities[0].id }))
    await vi.waitFor(() => expect(document.querySelector('[data-part="PlacePage"] .grey-rows')).toBeTruthy())
    expect(parts()).not.toContain('PlaceText')
    await act(async () => answer())
    await shows('PlaceText')
  })

  it.each([
    ['stock', 'StockPage'], ['search', 'SearchPage'], ['basket', 'BasketPage'], ['place', 'PlacePage'],
    ['places', 'PlacesPage'], ['kept', 'KeptPage'], ['walk', 'WalkPage'], ['shops', 'RecordShopsPage'],
    ['menu', 'MenuPage'], ['keys', 'KeyboardPage'],
  ])('mounts the page "%s"', async (name, part) => {
    render(<App />)
    await go((s) => s.openPage({ name, id: 'meadow' }))
    await shows('Page', part, 'SiteLinks', 'BottomBar')
  })
})
