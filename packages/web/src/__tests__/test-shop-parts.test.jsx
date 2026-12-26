import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { BASKET_KEY, FIRST } from '../stores/useShopStore'
import BasketCount from '../shop/BasketCount'
import BasketPage from '../shop/BasketPage'
import PriceTag from '../shop/PriceTag'
import RecordDock from '../shop/RecordDock'
import { viewOf } from '../shop/offer'
import { heardFirst, inTurn } from '../shop/records'
import { forgetSeen, seen } from '../shop/seen'
import Sent from '../shop/Sent'
import { record } from './fixtures'

const eur = (amount_minor) => ({ amount_minor, currency: 'EUR' })
const set = (more) => act(() => useShopStore.setState(more))
const dock = () => document.querySelector('[data-part="RecordDock"]')

beforeEach(() => {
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

  it('says nothing of a record kept on this device before the shop has', () => {
    const { container } = render(<PriceTag record={record(1, { state: null, price: null })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('gives a state in short words in place of a price', () => {
    render(<PriceTag record={record(1, { state: 'preorder' })} />)
    expect(screen.getByText('Pre-order')).toBeInTheDocument()
  })

  it('puts the first record that can be heard in front', () => {
    const list = [record(1, { has_audio: false }), record(2), record(3)]
    expect(heardFirst(list).map((r) => r.id)).toEqual([1002, 1001, 1003])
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
