import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { BASKET_KEY, FIRST, PREVIEW_KEY, SENT_KEY } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { forgetSeen } from '../shop/seen'
import { viewOf } from '../shop/offer'
import { record } from './fixtures'

const state = () => useShopStore.getState()
const eur = (amount_minor) => ({ amount_minor, currency: 'EUR' })
const HANDOFF = 'https://shop.invalid/?world_add='
const stored = (key) => JSON.parse(localStorage.getItem(key) ?? '[]')

/** What the live check says of each id: [state, price, reason]. */
let shop
const live = vi.fn(async (ids) => ({
  outcome: 'answer',
  data: {
    mode: shop.mode, handoff: HANDOFF,
    items: ids.map((id) => {
      const [s = 'buy', price = 1000, reason = null] = shop.items[id] ?? []
      return { id, sku: `ZZT00${id - 1000}`, state: s, price: eur(price), reason }
    }),
  },
}))
let assign

beforeEach(() => {
  localStorage.clear()
  forgetSeen()
  shop = { mode: 'on', items: {} }
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  vi.spyOn(shopApi, 'live').mockImplementation(live)
  live.mockClear()
  useShopStore.setState({ ...FIRST, basket: [], sent: [], offers: {}, ready: true, mode: 'on', shopMode: 'on' })
  useStore.setState({ stop: { kind: 'genre', id: 'meadow', skus: ['ZZT001'] }, index: 0, page: null })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('buy', () => {
  it('asks the shop, writes down what was sent, then leaves with the id only', async () => {
    await state().buy(record(1))
    expect(live).toHaveBeenCalledWith([1001])
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001`)
    expect(stored(SENT_KEY)).toMatchObject([{ id: 1001 }])
    expect(state().checking).toBe(true) // until the page is gone
  })

  it('sends once when tapped twice', async () => {
    const first = state().buy(record(1))
    state().buy(record(1))
    await first
    state().buy(record(1))
    expect(assign).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a new price', ['buy', 1200], { kind: 'price', was: eur(1000) }],
    ['sold', ['unavailable', 1000, 'sold_out'], { kind: 'gone' }],
    ['held', ['unavailable', 1000, 'held'], { kind: 'gone' }],
  ])('sends nothing on %s', async (_, answer, notice) => {
    shop.items[1001] = answer
    await state().buy(record(1))
    expect(assign).not.toHaveBeenCalled()
    expect(state().notice).toMatchObject({ ...notice, sku: 'ZZT001' })
    expect(state().checking).toBe(false)
    expect(stored(SENT_KEY)).toEqual([])
  })

  it('leaves at the new price on the second tap', async () => {
    shop.items[1001] = ['buy', 1200]
    await state().buy(record(1))
    await state().buy(record(1))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001`)
  })

  it('sends nothing when the shop does not answer, and is silent', async () => {
    shopApi.live.mockResolvedValue({ outcome: 'silent', reason: 'server' })
    await state().buy(record(1))
    expect(assign).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ health: 'silent', notice: { kind: 'failed' } })
    expect(viewOf(record(1), state())).toMatchObject({ kind: 'silent', price: null })
  })

  it('gives up when the visitor went to another record while it checked', async () => {
    const stop = useShopStore.getState().start()
    useShopStore.setState({ ready: true, mode: 'on', shopMode: 'on' })
    let answer
    shopApi.live.mockReturnValue(new Promise((done) => { answer = done }))
    const tap = state().buy(record(1))
    useStore.setState({ stop: { kind: 'genre', id: 'meadow', skus: ['ZZT002'] } })
    expect(state().checking).toBe(false)
    answer({ outcome: 'answer', data: { mode: 'on', handoff: HANDOFF, items: [{ id: 1001, sku: 'ZZT001', state: 'buy', price: eur(1000), reason: null }] } })
    await tap
    expect(assign).not.toHaveBeenCalled()
    stop()
  })

  it('takes the preview key along in preview only', async () => {
    localStorage.setItem(PREVIEW_KEY, 'k y')
    shop.mode = 'preview'
    useShopStore.setState({ mode: 'preview', shopMode: 'preview' })
    await state().buy(record(1))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001&world_key=k%20y`)
  })

  it('is closed in preview without a key', async () => {
    shop.mode = 'preview'
    await state().check([1001])
    expect(state().mode).toBe('off')
    state().setPreview('abc')
    expect(state().mode).toBe('preview')
    state().setPreview(null)
    expect(state().mode).toBe('off')
  })
})

describe('the basket', () => {
  it('keeps what the contract says of a record and no more', () => {
    state().add(record(1))
    expect(stored(BASKET_KEY)).toEqual([{
      id: 1001, sku: 'ZZT001', title: 'Record 1', artists: ['Nora Plume'], price: eur(1000), image: { thumb: null, large: null },
    }])
    state().add(record(1))
    expect(state().basket).toHaveLength(1)
  })

  it('holds 20 records and explains the 21st', () => {
    for (let n = 1; n <= 21; n += 1) state().add(record(n))
    expect(state().basket).toHaveLength(20)
    expect(state().notice).toMatchObject({ kind: 'full', sku: 'ZZT0021' })
  })

  it('reads again before writing, so a line of another tab stays', () => {
    state().add(record(1))
    localStorage.setItem(BASKET_KEY, JSON.stringify([...stored(BASKET_KEY), { ...stored(BASKET_KEY)[0], id: 1002, sku: 'ZZT002' }]))
    state().add(record(3))
    expect(state().basket.map((l) => l.id)).toEqual([1001, 1002, 1003])
  })

  it('counts damaged storage as empty', () => {
    localStorage.setItem(BASKET_KEY, '{not json')
    state().add(record(1))
    expect(state().basket).toHaveLength(1)
    localStorage.setItem(BASKET_KEY, '[null, {"id": "x"}]')
    state().add(record(2))
    expect(state().basket.map((l) => l.id)).toEqual([1002])
  })

  it('puts a line back where it was, with its sent mark', () => {
    for (let n = 1; n <= 3; n += 1) state().add(record(n))
    localStorage.setItem(SENT_KEY, JSON.stringify([{ id: 1002, at: new Date().toISOString() }]))
    state().remove('ZZT002')
    expect(state().basket.map((l) => l.id)).toEqual([1001, 1003])
    expect(stored(SENT_KEY)).toEqual([])
    state().undo()
    expect(state().basket.map((l) => l.id)).toEqual([1001, 1002, 1003])
    expect(state().sentAt(1002)).toBeTruthy()
  })

  it('takes out what was sent, forgets a mark after 30 days', () => {
    for (let n = 1; n <= 3; n += 1) state().add(record(n))
    const days = (n) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString()
    localStorage.setItem(SENT_KEY, JSON.stringify([{ id: 1001, at: days(31) }, { id: 1002, at: days(29) }]))
    state().takeOutSent()
    expect(state().basket.map((l) => l.id)).toEqual([1001, 1003])
  })

  it('leaves with what can be bought, once nothing has changed since it was shown', async () => {
    for (let n = 1; n <= 3; n += 1) state().add(record(n))
    shop.items[1002] = ['unavailable', 1000, 'sold_out']
    shop.items[1003] = ['buy', 1500]
    useStore.setState({ stop: null, page: { name: 'basket' } })
    // What the page counts in its total: first as the lines were kept, then as the shop answered.
    await state().buyAll(new Map([[1001, eur(1000)], [1002, eur(1000)], [1003, eur(1000)]]))
    expect(assign).not.toHaveBeenCalled()
    await state().buyAll(new Map([[1001, eur(1000)], [1003, eur(1500)]]))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001,1003`)
    expect(stored(SENT_KEY).map((s) => s.id)).toEqual([1001, 1003])
    expect(stored(BASKET_KEY).map((l) => l.price.amount_minor)).toEqual([1000, 1000, 1500])
  })

  it('sends nothing the page left out of its total, even when it can be bought again', async () => {
    for (let n = 1; n <= 2; n += 1) state().add(record(n))
    useStore.setState({ stop: null, page: { name: 'basket' } })
    await state().buyAll(new Map([[1001, eur(1000)]]))
    expect(assign).not.toHaveBeenCalled()
    await state().buyAll(new Map([[1001, eur(1000)], [1002, eur(1000)]]))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001,1002`)
  })
})

describe('health', () => {
  it('asks in groups of 20', async () => {
    await state().check(Array.from({ length: 25 }, (_, i) => 1001 + i))
    expect(live.mock.calls.map(([ids]) => ids.length)).toEqual([20, 5])
  })

  it('stays silent until the live check answers, then says prices are back', async () => {
    vi.useFakeTimers()
    shopApi.live.mockResolvedValueOnce({ outcome: 'silent', reason: 'timeout' })
    await state().check([1001])
    expect(state().health).toBe('silent')
    const before = state().epoch
    await vi.advanceTimersByTimeAsync(15_000) // asked again by itself
    expect(state().health).toBe('ok')
    expect(state().epoch).toBe(before + 1)
  })

  it('keeps the counts it has when the minute after brings the same, so nothing is drawn again', async () => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    let counts = { meadow: 2, tunnel: 1 }
    vi.spyOn(shopApi, 'status').mockResolvedValue(answer({ mode: 'on', catalogue: { stale: false, updated_at: null, on_sale: 3 } }))
    vi.spyOn(shopApi, 'genres').mockImplementation(async () => answer({ counts: { ...counts }, unplaced: 0 }))
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(0)
    const first = state().counts
    expect(first).toEqual(counts)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(shopApi.genres).toHaveBeenCalledTimes(2)
    expect(state().counts).toBe(first)
    counts = { meadow: 2 }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state().counts).toEqual(counts)
    stop()
  })

  it('does not ask when the shop is off', async () => {
    useShopStore.setState({ mode: 'off', shopMode: 'off' })
    expect(await state().check([1001])).toBe(null)
    expect(live).not.toHaveBeenCalled()
  })
})
