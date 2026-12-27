import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { BASKET_KEY, FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { setLang } from '../lib/words'
import BasketCount from '../shop/BasketCount'
import BasketPage from '../shop/BasketPage'
import PriceTag from '../shop/PriceTag'
import RecordDock from '../shop/RecordDock'
import Rows from '../shop/Rows'
import { viewOf } from '../shop/offer'
import { openRecord } from '../shop/openRecord'
import { heardFirst, inTurn, useList, useStopRecords } from '../shop/records'
import { forgetSeen, seen } from '../shop/seen'
import Sent from '../shop/Sent'
import { record } from './fixtures'

const eur = (amount_minor) => ({ amount_minor, currency: 'EUR' })
const set = (more) => act(() => useShopStore.setState(more))
const dock = () => document.querySelector('[data-part="RecordDock"]')

beforeEach(() => {
  setLang('en')
  useShopStore.setState({ ...FIRST, basket: [], sent: [], offers: {}, ready: true, mode: 'on', shopMode: 'on' })
})

describe('what may be said about a record', () => {
  const known = { offers: {}, health: 'ok', mode: 'on', ready: true, failed: false }

  it.each([
    ['silent before off', { health: 'silent', mode: 'off' }, {}, 'silent'],
    ['old catalogue', { health: 'stale' }, {}, 'silent'],
    ['nothing heard yet', { ready: false }, {}, 'wait'],
    ['off', { mode: 'off' }, {}, 'off'],
    ['buy without a price', {}, { price: null }, 'silent'],
    ['sold', {}, { state: 'unavailable', reason: 'sold_out' }, 'sold_out'],
    ['the last live answer first', { offers: { ZZT001: { state: 'preorder', price: eur(1) } } }, {}, 'preorder'],
  ])('%s', (_, store, more, kind) => {
    expect(viewOf(record(1, more), { ...known, ...store }).kind).toBe(kind)
  })

  it('gives no price when it must not', () => {
    expect(viewOf(record(1), { ...known, health: 'silent' }).price).toBe(null)
    expect(viewOf(record(1), { ...known, mode: 'off' }).price).toBe(null)
  })
})

describe('the dock of a record', () => {
  it('offers the price, the basket and Buy, then keeps the record', () => {
    render(<RecordDock record={record(1)} />)
    expect(dock()).toHaveTextContent('€10.00')
    expect(dock()).toHaveTextContent('French VAT included. Delivery from €4.50 in France')
    expect(screen.getByRole('button', { name: /^Buy/ })).toHaveTextContent('You pay on yoyaku.io')
    act(() => screen.getByRole('button', { name: '+ Basket' }).click())
    expect(screen.getByRole('button', { name: 'In basket' })).toBeInTheDocument()
  })

  it('lets a price that changed by itself stand a second before Buy takes a tap', () => {
    vi.useFakeTimers()
    render(<RecordDock record={record(1)} />)
    const buy = () => screen.getByRole('button', { name: /^Buy/ })
    set({ offers: { ZZT001: { state: 'buy', price: eur(1000) } } })
    expect(buy()).not.toHaveAttribute('aria-disabled', 'true')
    set({ offers: { ZZT001: { state: 'buy', price: eur(1650) } } })
    expect(dock()).toHaveTextContent('€16.50')
    expect(buy()).toHaveAttribute('aria-disabled', 'true')
    act(() => vi.advanceTimersByTime(1000))
    expect(buy()).not.toHaveAttribute('aria-disabled', 'true')
    vi.useRealTimers()
  })

  it.each([
    ['reserve', ['To reserve', '€10.00, French VAT included', 'Reserve on yoyaku.io']],
    ['soon', ['Coming soon', 'Not out yet', 'See it on yoyaku.io']],
    ['sold_out', ['Sold out', 'It may come back']],
  ])('has its words and no Buy when the record is %s', (state, words) => {
    render(<RecordDock record={record(1, { state, url: 'https://shop.invalid/release/1/' })} />)
    for (const text of words) expect(dock()).toHaveTextContent(text)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says that it opens the shop once the stock is checked', () => {
    render(<RecordDock record={record(1)} />)
    set({ checking: true, target: 'ZZT001' })
    expect(screen.getByRole('button', { name: /^Checking stock/ })).toBeInTheDocument()
    set({ slow: true })
    expect(screen.getByRole('button', { name: /^Still checking/ })).toBeInTheDocument()
    set({ slow: false, leaving: true })
    expect(screen.getByRole('button', { name: /^Opening yoyaku\.io/ })).toHaveAttribute('aria-disabled', 'true')
  })

  it('takes a visitor who reads French to the French page of the shop', () => {
    const page = 'https://yoyaku.io/release/nora-plume-first-light-zzt001/'
    const see = () => dock().querySelector('a.shop-link').getAttribute('href')
    render(<RecordDock record={record(1, { state: 'reserve', url: page })} />)
    expect(see()).toBe(page)
    act(() => setLang('fr'))
    expect(screen.getByRole('link', { name: 'Réserver sur yoyaku.io' })).toBeInTheDocument()
    expect(see()).toBe('https://yoyaku.io/fr/release/nora-plume-first-light-zzt001/')
    set({ offers: { ZZT001: { state: 'unavailable', reason: 'hidden', price: null } } })
    expect(see()).toBe('https://yoyaku.io/fr/')
    act(() => setLang('en'))
    expect(see()).toBe('https://yoyaku.io/')
  })

  it('shows no price and no button when the shop is silent or off', () => {
    render(<RecordDock record={record(1, { url: 'https://shop.invalid/release/1/', has_audio: true })} />)
    set({ health: 'silent' })
    expect(dock()).toHaveTextContent('No price right now')
    expect(dock()).not.toHaveTextContent('€')
    set({ health: 'ok', mode: 'off' })
    expect(dock()).toHaveTextContent('Listening here')
    expect(dock()).not.toHaveTextContent('€')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('does not say "Listening here" of a record without an excerpt', () => {
    render(<RecordDock record={record(1, { url: 'https://shop.invalid/release/1/', has_audio: false })} />)
    set({ health: 'ok', mode: 'off' })
    expect(dock()).toHaveTextContent('Price and stock are on yoyaku.io')
    expect(dock()).not.toHaveTextContent('Listening here')
  })

  it('forgets that the price has changed once it is the old one again', () => {
    render(<RecordDock record={record(1)} />)
    set({ notice: { kind: 'price', sku: 'ZZT001', was: eur(1000) }, offers: { ZZT001: { state: 'buy', price: eur(1200) } } })
    expect(dock()).toHaveTextContent('€12.00 instead of €10.00. Nothing was sent yet.')
    set({ sent: [{ id: 1001, at: new Date().toISOString() }] })
    expect(dock()).toHaveTextContent('€12.00 instead of €10.00. Nothing was sent this time.')
    set({ offers: { ZZT001: { state: 'buy', price: eur(1000) } } })
    expect(dock()).not.toHaveTextContent('instead of')
  })

  it('shows nothing about price before the first answer', () => {
    useShopStore.setState({ ready: false, mode: 'off', shopMode: 'off' })
    render(<RecordDock record={record(1)} />)
    expect(dock()).toHaveTextContent('')
  })
})

describe('the basket page', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
    forgetSeen()
  })

  it('says no price and sends nothing until the shop has answered, then only at the price shown', async () => {
    // The list of the shop says €10.00; the line was kept when the record cost €12.00.
    seen([record(1)])
    const line = { ...record(1), price: eur(1200) }
    localStorage.setItem(BASKET_KEY, JSON.stringify([line]))
    useShopStore.setState({ basket: [line] })
    const answer = (price) => ({ outcome: 'answer', data: { mode: 'on', handoff: 'https://shop.invalid/?world_add=', items: [
      { id: 1001, sku: 'ZZT001', state: 'buy', price: eur(price), reason: null },
    ] } })
    let open
    vi.spyOn(shopApi, 'live').mockImplementationOnce(() => new Promise((done) => { open = done })).mockResolvedValue(answer(1500))
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    render(<BasketPage />)
    expect(screen.getByRole('button', { name: /^Checking stock/ })).toHaveAttribute('aria-disabled', 'true')
    expect(document.body).not.toHaveTextContent(/€1\d\.00/)
    await act(async () => screen.getByRole('button', { name: /^Checking stock/ }).click())
    expect(shopApi.live).toHaveBeenCalledTimes(1)
    await act(async () => open(answer(1300)))
    await act(async () => screen.getByRole('button', { name: /^Buy at €13\.00/ }).click())
    expect(assign).not.toHaveBeenCalled() // it costs €15.00 by now
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /^Buy at €15\.00/ })).not.toHaveAttribute('aria-disabled'), 3000)
    await act(async () => screen.getByRole('button', { name: /^Buy at €15\.00/ }).click())
    expect(assign).toHaveBeenCalledWith('https://shop.invalid/?world_add=1001')
  })

  it('says on the screen why Undo brings nothing back', () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ ...record(1), id: 1001 + i, sku: `FULL-${i}` }))
    localStorage.setItem(BASKET_KEY, JSON.stringify(lines))
    useShopStore.setState({ basket: lines, taken: { lines: [[4, { ...record(1), id: 1500, sku: 'ZZT500' }]], sent: [], top: false } })
    vi.spyOn(shopApi, 'live').mockImplementation(() => new Promise(() => {}))
    render(<BasketPage />)
    expect(document.querySelector('.taken')).toHaveTextContent('Taken out.')
    expect(document.querySelector('.taken')).not.toHaveTextContent('Your basket is full.')
    act(() => screen.getByRole('button', { name: 'Undo' }).click())
    expect(document.querySelector('.taken')).toHaveTextContent('Taken out. Your basket is full.')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    set({ basket: lines.slice(1) }) // another tab took one out: there is room now
    expect(document.querySelector('.taken')).not.toHaveTextContent('Your basket is full.')
  })

  it('does not say that nothing was sent about a record that was', async () => {
    const line = { ...record(1), price: eur(1000) }
    useShopStore.setState({
      basket: [line], sent: [{ id: 1001, at: new Date().toISOString() }],
      offers: { ZZT001: { state: 'buy', price: eur(1200), reason: null, at: Date.now() } },
    })
    vi.spyOn(shopApi, 'live').mockImplementation(() => new Promise(() => {}))
    render(<BasketPage />)
    expect(document.body).toHaveTextContent('Record 1 is now €12.00. It was €10.00. Nothing was sent this time.')
    expect(document.body).not.toHaveTextContent('Nothing was sent yet')
  })
})

describe('lists', () => {
  it('counts only what one tap would send', () => {
    const lines = [record(1), record(2)]
    useShopStore.setState({ basket: lines })
    const { container } = render(<BasketCount />)
    expect(container).toHaveTextContent('2, 2 records')
    set({ offers: { ZZT002: { state: 'unavailable' } } })
    expect(container).toHaveTextContent('1, 1 record')
    set({ health: 'silent' }) // nothing can be known: what is kept
    expect(container).toHaveTextContent('2, 2 records')
    set({ health: 'ok', mode: 'off' })
    expect(container).toBeEmptyDOMElement()
  })

  it('goes on after the last record that was loaded, when one is opened from "Newest"', async () => {
    const all = Array.from({ length: 5 }, (_, i) => record(i + 1))
    const pages = { '': [all.slice(0, 2), 'two'], two: [all.slice(2, 4), 'four'], four: [all.slice(4), null] }
    const inStock = vi.spyOn(shopApi, 'inStock').mockImplementation(async ({ cursor = '' }) => {
      const [items, next] = pages[cursor]
      return { outcome: 'answer', data: { total: 5, items, next, stale: false } }
    })
    useStore.setState({ stop: null, page: { name: 'stock', q: 'new' } })
    const list = renderHook(() => useList({ state: 'buy', sort: 'new' }))
    await vi.waitFor(() => expect(list.result.current.status).toBe('ok'))
    openRecord(all[1], list.result.current.records)
    list.unmount()
    const row = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    const skus = () => row.result.current.records.map((r) => r.sku)
    await vi.waitFor(() => expect(row.result.current.status).toBe('ok'))
    expect(inStock).toHaveBeenCalledTimes(1) // the row is there at once: it came with the list
    expect(row.result.current).toMatchObject({ total: 5, goesOn: true })
    for (const n of [4, 5]) {
      await act(() => row.result.current.more())
      expect(skus()).toEqual(all.slice(0, n).map((r) => r.sku))
      // The place writes its row down: nothing is loaded again for that.
      act(() => useStore.getState().setRow(skus()))
      await act(async () => {})
      expect(row.result.current).toMatchObject({ status: 'ok', total: 5, goesOn: n < 5 })
      expect(skus()).toHaveLength(n)
    }
    expect(inStock.mock.calls.slice(1).map(([params]) => params)).toEqual([
      { state: 'buy', sort: 'new', limit: 50, cursor: 'two' }, { state: 'buy', sort: 'new', limit: 50, cursor: 'four' },
    ])
    expect(useStore.getState()).toMatchObject({ index: 1, sku: 'ZZT002' })
    // After a reload nothing is known but the row: it is read again as the shop lists it now.
    row.unmount()
    forgetSeen()
    const again = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    await vi.waitFor(() => expect(again.result.current.status).toBe('ok'))
    expect(inStock.mock.calls[3][0]).toMatchObject({ state: 'buy', sort: 'new' })
    expect(again.result.current.records.map((r) => r.sku)).toContain('ZZT002')
    vi.restoreAllMocks()
  })

  it('says that its rest did not load, and "Try again" asks for that rest only', async () => {
    const lost = { outcome: 'silent' }
    const answers = [{ total: 3, items: [record(1), record(2)], next: 'two' }, lost, lost, { total: 3, items: [record(3)], next: null }]
    const inStock = vi.spyOn(shopApi, 'inStock').mockImplementation(async () => {
      const data = answers.shift()
      return data === lost ? lost : { outcome: 'answer', data: { ...data, stale: false } }
    })
    const List = () => {
      const list = useList({ state: 'buy', sort: 'new' })
      return list.status === 'ok' && <><Rows list={list} /><button onClick={list.more}>end</button></>
    }
    const { container } = render(<List />)
    const grey = () => container.querySelectorAll('.grey-rows li').length
    const rows = () => container.querySelectorAll('.records li').length
    const alert = () => container.querySelector('[role="alert"]')
    await vi.waitFor(() => expect(rows()).toBe(2))
    expect(grey()).toBe(3)
    for (let i = 0; i < 2; i += 1) { // asked again by itself, the message stays
      await act(async () => screen.getByRole('button', { name: 'end' }).click())
      expect(alert()).toHaveTextContent('The rest of this list did not load.')
      expect(grey()).toBe(0)
    }
    act(() => screen.getByRole('button', { name: 'Try again' }).click())
    expect(grey()).toBe(3)
    await vi.waitFor(() => expect(rows()).toBe(3))
    expect(grey()).toBe(0)
    expect(alert()).toBe(null)
    expect(inStock.mock.calls.map(([params]) => params.cursor)).toEqual([undefined, 'two', 'two', 'two'])
    vi.restoreAllMocks()
  })

  it('goes on where the whole shop does, although the list of a genre ends on the same record', async () => {
    forgetSeen()
    const all = [record(1), record(2), record(3)]
    vi.spyOn(shopApi, 'inStock').mockImplementation(async ({ genre }) => ({
      outcome: 'answer',
      data: genre ? { total: 1, items: [all[1]], next: null, stale: false } : { total: 3, items: all.slice(0, 2), next: 'two', stale: false },
    }))
    useStore.setState({ stop: null, page: { name: 'stock', q: 'new' } })
    const list = renderHook(() => useList({ state: 'buy', sort: 'new' }))
    await vi.waitFor(() => expect(list.result.current.status).toBe('ok'))
    const place = renderHook(() => useList({ genre: 'meadow', state: 'buy', sort: 'new' }))
    await vi.waitFor(() => expect(place.result.current.status).toBe('ok'))
    openRecord(all[1], list.result.current.records)
    const row = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    await vi.waitFor(() => expect(row.result.current.status).toBe('ok'))
    expect(row.result.current).toMatchObject({ total: 3, goesOn: true })
    vi.restoreAllMocks()
  })

  it('says nothing of a record kept on this device before the shop has', () => {
    const { container } = render(<PriceTag record={record(1, { state: null, price: null })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('gives a state in short words in place of a price', () => {
    render(<PriceTag record={record(1, { state: 'preorder' })} />)
    expect(screen.getByText('Pre-order')).toBeInTheDocument()
  })

  it('puts the records that can be heard first, in each page of twenty', () => {
    expect(heardFirst([record(1, { has_audio: false }), record(2), record(3)]).map((r) => r.id)).toEqual([1002, 1003, 1001])
    const silent = [0, 1, 19, 20, 41]
    const row = heardFirst(Array.from({ length: 45 }, (_, i) => ({ sku: i, has_audio: !silent.includes(i) }))).map((r) => r.sku)
    expect(row.slice(17, 22)).toEqual([0, 1, 19, 21, 22])
    expect(row.slice(38)).toEqual([39, 20, 40, 42, 43, 44, 41])
  })

  it('has one order for a genre, read a page at a time or at once', async () => {
    const all = Array.from({ length: 40 }, (_, i) => record(i, { sku: `P${i}`, has_audio: ![0, 20].includes(i) }))
    vi.spyOn(shopApi, 'inStock').mockImplementation(async ({ limit, cursor }) => {
      const [from, to] = [Number(cursor ?? 0), Number(cursor ?? 0) + limit]
      return { outcome: 'answer', data: { items: all.slice(from, to), total: 40, next: to < 40 ? String(to) : null, stale: false } }
    })
    const stop = { kind: 'genre', id: 'techno', title: 'Techno', skus: [] }
    const order = ({ result }) => result.current.records.map((r) => r.sku)
    act(() => useStore.setState({ stop, page: null, index: 0, sku: null }))
    const paged = renderHook(() => useStopRecords(stop))
    await vi.waitFor(() => expect(order(paged)).toHaveLength(20))
    await act(() => paged.result.current.more())
    const row = order(paged)
    expect([row[0], row[19], row[20], row[39]]).toEqual(['P1', 'P0', 'P21', 'P20'])
    paged.unmount()

    forgetSeen()
    act(() => useStore.setState({ stop, index: 25, sku: row[25] }))
    const again = renderHook(() => useStopRecords(stop))
    await vi.waitFor(() => expect(order(again)).toEqual(row))
    again.unmount()
    act(() => useStore.setState({ stop: null, index: 0, sku: null }))
  })

  it('takes the sounds of a city in turn, 8 different records', () => {
    const a = [1, 2, 3, 4, 5].map((n) => record(n))
    const b = [1, 6, 7, 8, 9].map((n) => record(n))
    expect(inTurn([a, b]).map((r) => r.id - 1000)).toEqual([1, 2, 6, 3, 7, 4, 8, 5])
  })

  it('says the time on the day of sending, then the date', () => {
    const at = new Date(2026, 11, 24, 14, 5).toISOString()
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 23, 0) })
    expect(render(<Sent at={at} />).container.textContent).toBe('You left for yoyaku.io at 14:05.')
    vi.setSystemTime(new Date(2026, 11, 25, 0, 1))
    expect(render(<Sent at={at} />).container.textContent).toBe('You left for yoyaku.io on 24 December.')
    vi.useRealTimers()
  })
})
