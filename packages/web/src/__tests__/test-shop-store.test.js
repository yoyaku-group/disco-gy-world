import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as first from '../first'
import { shopApi } from '../lib/shopApi'
import useShopStore, { BASKET_KEY, FIRST, PREVIEW_KEY, SENT_KEY, watch } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { forgetSeen } from '../shop/seen'
import { viewOf } from '../shop/offer'
import { record } from './fixtures'

const state = () => useShopStore.getState()
const eur = (amount_minor) => ({ amount_minor, currency: 'EUR' })
const HANDOFF = 'https://shop.invalid/?world_add='
const stored = (key) => JSON.parse(localStorage.getItem(key) ?? '[]')
const leavePage = () => window.dispatchEvent(new Event('pagehide'))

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
/** The new price has stood long enough to be read. */
const read = () => vi.waitFor(() => expect(state().settling).toBe(false), 3000)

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

describe('what this device kept', () => {
  it('leaves out a line no shop can answer', () => {
    const line = { sku: 'ZZT001', title: 'First Light', artists: ['a'], price: eur(1000), image: null }
    localStorage.setItem(BASKET_KEY, JSON.stringify([
      { ...line, id: 1001 }, { ...line, id: 0 }, { ...line, id: -5 }, { ...line, id: 1e21 }, { ...line, id: 7, artists: [{}] },
    ]))
    state().remove('nothing')
    expect(state().basket.map((l) => l.id)).toEqual([1001])
  })
})

describe('what the shop said before the app arrived', () => {
  const STATUS = { mode: 'off', catalogue: { updated_at: '2026-12-27T08:00:00Z', on_sale: 5, stale: false } }
  const GENRES = { counts: { meadow: 3 }, unplaced: 2 }
  /** The shop's answers to the first questions of the page; one that is not named never comes. */
  const said = async (answers, more) => {
    useShopStore.setState({ ...FIRST, ...more })
    vi.stubGlobal('fetch', vi.fn((url) => (answers[url] ? Promise.resolve(new Response(JSON.stringify(answers[url]))) : new Promise(() => {}))))
    first.askFirst({ search: '' }, null)
    await new Promise((done) => setTimeout(done, 0))
    state().hearFirst()
  }
  afterEach(() => { [first.STATUS, first.GENRES].forEach(first.taken) })

  it('is known at the first drawing, and not asked again', async () => {
    await said({ [first.STATUS]: STATUS, [first.GENRES]: GENRES })
    expect(state()).toMatchObject({ ready: true, mode: 'off', total: 5, counts: { meadow: 3 }, counted: true, unplaced: 2 })
    const { counts } = state()
    const stop = state().start()
    await vi.waitFor(() => expect(first.arrived(first.GENRES)).toBeUndefined())
    await new Promise((done) => setTimeout(done, 0))
    expect(fetch).toHaveBeenCalledTimes(3) // the map, status, genres
    expect(state().epoch).toBe(0) // no list is read a second time
    expect(state().counts).toBe(counts)
    stop()
  })

  it('has the basket asked about once', async () => {
    const line = { id: 1001, sku: 'ZZT001', title: 'First Light', artists: ['a'], price: eur(1000), image: null }
    localStorage.setItem(BASKET_KEY, JSON.stringify([line]))
    await said({ [first.STATUS]: { ...STATUS, mode: 'on' }, [first.GENRES]: GENRES }, { basket: [line] })
    const stop = state().start()
    await vi.waitFor(() => expect(state().offers.ZZT001?.state).toBe('buy'))
    await new Promise((done) => setTimeout(done, 0))
    expect(live).toHaveBeenCalledTimes(1)
    stop()
  })

  it.each([
    ['the counts are still on their way', { [first.STATUS]: STATUS }],
    ['nothing has come', {}],
    ['the answer is not one of the shop', { [first.STATUS]: { error: 'x' }, [first.GENRES]: GENRES }],
  ])('leaves the screen as it was when %s', async (_, answers) => {
    await said(answers)
    expect(state()).toMatchObject({ ready: false, failed: false, counted: null, total: null })
  })
})

describe('a page left open', () => {
  it('hears within a minute that the shop has stopped its sales', async () => {
    vi.useFakeTimers()
    vi.spyOn(shopApi, 'genres').mockResolvedValue({ outcome: 'answer', data: { counts: {}, unplaced: 0 } })
    const status = vi.spyOn(shopApi, 'status').mockImplementation(async () => ({
      outcome: 'answer', data: { mode: shop.mode, catalogue: { on_sale: 2, stale: false, updated_at: '2026-12-25T10:00:00Z' } },
    }))
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(status).toHaveBeenCalledExactlyOnceWith({ now: false }) // the first drawing waits for nobody
    shop.mode = 'off'
    await vi.advanceTimersByTimeAsync(50_000)
    expect(status).toHaveBeenLastCalledWith({ now: true })
    expect(state().mode).toBe('off')
    stop()
  })
})

describe('buy', () => {
  it('asks the shop, writes down what was sent, then leaves with the id only', async () => {
    await state().buy(record(1))
    expect(live).toHaveBeenCalledWith([1001])
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001`)
    expect(state().checking).toBe(true) // until the page is gone
    expect(stored(SENT_KEY)).toEqual([])
    leavePage()
    expect(stored(SENT_KEY)).toMatchObject([{ id: 1001 }])
  })

  // iOS opens yoyaku.io in a sheet above a site of the home screen: its page is never left.
  it('writes it down at once in a page opened from the home screen', async () => {
    vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('standalone'), addEventListener() {}, removeEventListener() {} }))
    await state().buy(record(1))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001`)
    expect(stored(SENT_KEY)).toMatchObject([{ id: 1001 }])
  })

  it('does not say it was sent when the order form never came', async () => {
    vi.useFakeTimers()
    await state().buy(record(1))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(state()).toMatchObject({ checking: false, sent: [] })
    await vi.advanceTimersByTimeAsync(60_000)
    leavePage() // closed much later: this is not a purchase
    expect(stored(SENT_KEY)).toEqual([])
  })

  it('does not say it was sent when a second tap was refused', async () => {
    vi.useFakeTimers()
    await state().buy(record(1))
    await vi.advanceTimersByTimeAsync(15_000)
    shop.items[1001] = ['buy', 1200]
    await state().buy(record(1))
    leavePage()
    expect(stored(SENT_KEY)).toEqual([])
  })

  it('believes the answer that was asked last, whatever the order in which they come', async () => {
    vi.useFakeTimers()
    const answers = []
    shopApi.live.mockImplementation(() => new Promise((done) => answers.push(done)))
    const items = (state, reason) => ({ outcome: 'answer', data: { mode: 'on', handoff: HANDOFF, items: [{ id: 1001, sku: 'ZZT001', state, price: eur(1000), reason }] } })
    const first = state().check([1001])
    vi.advanceTimersByTime(20)
    const second = state().check([1001])
    answers[1](items('unavailable', 'sold_out'))
    await second
    answers[0](items('buy', null))
    await first
    expect(viewOf(record(1), state()).kind).toBe('sold_out')
  })

  it('checks the stock, then opens the shop: it never says that it checks once it has', async () => {
    vi.useFakeTimers()
    let answer
    shopApi.live.mockImplementation((ids) => new Promise((done) => { answer = () => done(live(ids)) }))
    const tap = state().buy(record(1))
    await vi.advanceTimersByTimeAsync(2500)
    expect(state()).toMatchObject({ checking: true, slow: true, leaving: false })
    answer()
    await tap
    expect(assign).toHaveBeenCalledTimes(1)
    expect(state()).toMatchObject({ checking: true, slow: false, leaving: true })
    await vi.advanceTimersByTimeAsync(15_000) // the order form did not come
    expect(state()).toMatchObject({ checking: false, leaving: false })
  })

  it('stays with the newer answer when an older call gets none', async () => {
    vi.useFakeTimers()
    const answers = []
    shopApi.live.mockImplementation((ids) => (answers.length ? live(ids) : new Promise((done) => answers.push(done))))
    const first = state().check([1001])
    vi.advanceTimersByTime(20)
    await state().check([1001])
    answers[0]({ outcome: 'silent', reason: 'timeout' })
    await first
    expect(state().health).toBe('ok')
  })

  it('still says that nothing was sent when the answer of an older question comes after', async () => {
    vi.useFakeTimers()
    let opened
    shopApi.live.mockImplementationOnce((ids) => new Promise((done) => { opened = () => done(live(ids)) }))
      .mockResolvedValueOnce({ outcome: 'silent', reason: 'server' })
      .mockImplementation(live)
    const opening = state().check([1001])
    await state().buy(record(1))
    const said = { health: 'silent', notice: { kind: 'failed', sku: 'ZZT001' } }
    expect(state()).toMatchObject(said)
    opened()
    await opening
    expect(state()).toMatchObject(said)
    await vi.advanceTimersByTimeAsync(60_000) // the shop is asked again by itself
    expect(state()).toMatchObject({ health: 'ok', notice: null })
    expect(assign).not.toHaveBeenCalled()
  })

  it('sends nothing when the answer has no address to go to', async () => {
    shopApi.live.mockImplementation(async (ids) => {
      const { data } = await live(ids)
      return { outcome: 'answer', data: { ...data, handoff: undefined } }
    })
    await state().buy(record(1))
    expect(assign).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ health: 'silent', notice: { kind: 'failed' } })
  })

  it('takes the accepted price to the line of the basket', async () => {
    state().add(record(1))
    shop.items[1001] = ['buy', 1200]
    await state().buy(record(1))
    await read()
    await state().buy(record(1))
    expect(assign).toHaveBeenCalledTimes(1)
    expect(stored(BASKET_KEY)[0].price).toEqual(eur(1200))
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

  it('leaves at the new price on a second tap, not on the second half of a double tap', async () => {
    shop.items[1001] = ['buy', 1200]
    await state().buy(record(1))
    await state().buy(record(1))
    expect(assign).not.toHaveBeenCalled()
    await read()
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

  it('never drops the record of another tab to make room for Undo', () => {
    for (let n = 1; n <= 20; n += 1) state().add(record(n))
    state().remove('ZZT005')
    const other = { ...stored(BASKET_KEY)[0], id: 2000, sku: 'ZZT2000' }
    localStorage.setItem(BASKET_KEY, JSON.stringify([...stored(BASKET_KEY), other]))
    state().undo()
    expect(state().basket).toHaveLength(20)
    expect(state().basket.at(-1).id).toBe(2000)
    expect(state().taken).toMatchObject({ lines: [[4, { id: 1005 }]], full: true }) // Undo still stands
    state().remove('ZZT001')
    expect(state().taken.full).toBeFalsy()
  })

  it('counts a record once, and a mark from a clock that was ahead as of now', () => {
    const line = { ...record(1), image: null }
    localStorage.setItem(BASKET_KEY, JSON.stringify([line, line]))
    localStorage.setItem(SENT_KEY, JSON.stringify([{ id: 1001, at: new Date(Date.now() + 40 * 24 * 3600 * 1000).toISOString() }]))
    const stop = state().start()
    expect(state().basket).toHaveLength(1)
    expect(Date.parse(state().sentAt(1001))).toBeLessThanOrEqual(Date.now())
    stop()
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
    await state().buyAll(new Map([[1001, eur(1000)], [1003, eur(1500)]]))
    expect(assign).not.toHaveBeenCalled() // the second half of a double tap
    await read()
    await state().buyAll(new Map([[1001, eur(1000)], [1003, eur(1500)]]))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001,1003`)
    leavePage()
    expect(stored(SENT_KEY).map((s) => s.id)).toEqual([1001, 1003])
    expect(stored(BASKET_KEY).map((l) => l.price.amount_minor)).toEqual([1000, 1000, 1500])
  })

  it('sends nothing the page left out of its total, even when it can be bought again', async () => {
    for (let n = 1; n <= 2; n += 1) state().add(record(n))
    useStore.setState({ stop: null, page: { name: 'basket' } })
    await state().buyAll(new Map([[1001, eur(1000)]]))
    expect(assign).not.toHaveBeenCalled()
    await read()
    await state().buyAll(new Map([[1001, eur(1000)], [1002, eur(1000)]]))
    expect(assign).toHaveBeenCalledWith(`${HANDOFF}1001,1002`)
  })

  it('says on the screen why the tap sent nothing', async () => {
    for (let n = 1; n <= 2; n += 1) state().add(record(n))
    useStore.setState({ stop: null, page: { name: 'basket' } })
    await state().buyAll(new Map([[1001, eur(1000)]]))
    expect(state().notice).toMatchObject({ kind: 'changed' })
  })

  it('follows a record whose reference was corrected in the shop', async () => {
    localStorage.setItem(BASKET_KEY, JSON.stringify([{ id: 1001, sku: 'OLD-1', title: 'First Light', artists: ['a'], price: eur(1000), image: null }]))
    useShopStore.setState({ basket: stored(BASKET_KEY) })
    shop.items[1001] = ['buy', 1200]
    await state().check([1001])
    expect(state().basket).toMatchObject([{ id: 1001, sku: 'ZZT001', price: eur(1000) }])
    expect(stored(BASKET_KEY)).toMatchObject([{ sku: 'ZZT001' }])
    expect(state().offers.ZZT001.price).toEqual(eur(1200))
  })

  it('keeps a line whose price is damaged, without that price', () => {
    const line = (id, price) => ({ id, sku: `ZZT00${id - 1000}`, title: 't', artists: ['a'], price, image: null })
    localStorage.setItem(BASKET_KEY, JSON.stringify([line(1001, 'ten'), line(1002, { amount_minor: 700 }), line(1003, eur(900))]))
    state().add(record(4))
    expect(state().basket.map((l) => l.price)).toEqual([null, null, eur(900), eur(1000)])
  })
})

describe('health', () => {
  it('takes prices and counts away when the shop says nothing any more', async () => {
    vi.useFakeTimers()
    const status = vi.spyOn(shopApi, 'status').mockResolvedValue({ outcome: 'answer', data: { mode: 'on', catalogue: { stale: false, updated_at: null, on_sale: 3 } } })
    vi.spyOn(shopApi, 'genres').mockResolvedValue({ outcome: 'answer', data: { counts: { meadow: 3 }, unplaced: 0 } })
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(0)
    status.mockResolvedValue({ outcome: 'silent', reason: 'network' })
    shopApi.live.mockResolvedValue({ outcome: 'silent', reason: 'network' })
    await vi.advanceTimersByTimeAsync(75_000)
    expect(state().health).toBe('ok') // one answer missing is not silence
    await vi.advanceTimersByTimeAsync(120_000)
    expect(state().health).toBe('silent')
    stop()
  })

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

  it('has the lists on screen read again once the shop itself was read again', async () => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    const at = (updated_at) => answer({ mode: 'on', catalogue: { stale: false, updated_at, on_sale: 3 } })
    vi.spyOn(shopApi, 'genres').mockResolvedValue(answer({ counts: { meadow: 3 }, unplaced: 0 }))
    const status = vi.spyOn(shopApi, 'status').mockResolvedValue(at('2026-12-25T10:00:00Z'))
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(1000)
    const before = state().epoch
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state().epoch).toBe(before)
    status.mockResolvedValue(at('2026-12-25T10:10:00Z'))
    const over = watch([1001]) // a sheet, or a line of the basket
    live.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state().epoch).toBe(before + 1)
    expect(live).toHaveBeenCalledWith([1001])
    over()
    stop()
  })

  it('asks what the basket holds on arrival, and each time the shop has been read again', async () => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    const at = (updated_at, mode = 'on') => answer({ mode, catalogue: { stale: false, updated_at, on_sale: 3 } })
    vi.spyOn(shopApi, 'genres').mockResolvedValue(answer({ counts: { meadow: 3 }, unplaced: 0 }))
    const status = vi.spyOn(shopApi, 'status').mockResolvedValue(at('2026-12-25T10:00:00Z'))
    localStorage.setItem(BASKET_KEY, JSON.stringify([1, 2].map((n) => record(n))))
    shop.items[1002] = ['unavailable', 1000, 'sold_out']
    useShopStore.setState({ ...FIRST })
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(0)
    expect(live.mock.calls).toEqual([[[1001, 1002]]])
    expect(state().offers.ZZT002).toMatchObject({ reason: 'sold_out' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(live).toHaveBeenCalledTimes(1) // the shop has not been read again
    status.mockResolvedValue(at('2026-12-25T10:10:00Z'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(live).toHaveBeenCalledTimes(2)
    stop()
  })

  it.each([
    ['an empty basket', [], 'on'],
    ['a purchase that is closed', [1], 'off'],
    ['a preview without its key', [1], 'preview'],
  ])('asks nothing on arrival for %s', async (_, kept, mode) => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    vi.spyOn(shopApi, 'genres').mockResolvedValue(answer({ counts: { meadow: 3 }, unplaced: 0 }))
    vi.spyOn(shopApi, 'status').mockResolvedValue(answer({ mode, catalogue: { stale: false, updated_at: '2026-12-25T10:00:00Z', on_sale: 3 } }))
    localStorage.setItem(BASKET_KEY, JSON.stringify(kept.map((n) => record(n))))
    useShopStore.setState({ ...FIRST })
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(0)
    expect(live).not.toHaveBeenCalled()
    stop()
  })

  it('takes back the mark of a purchase that ended in a reload of this very page', () => {
    const mark = (id, ms) => ({ id, at: new Date(performance.timeOrigin + ms).toISOString() })
    localStorage.setItem(SENT_KEY, JSON.stringify([mark(1001, 30), mark(1002, -300)]))
    const type = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' }])
    state().start()()
    expect(state().sent.map((s) => s.id)).toEqual([1001, 1002])
    type.mockReturnValue([{ type: 'reload' }])
    state().start()()
    expect(state().sent.map((s) => s.id)).toEqual([1002])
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

  it('ends a silence on a page without records when status is heard again', async () => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    vi.resetModules()
    const { shopApi: api } = await import('../lib/shopApi')
    vi.spyOn(api, 'status').mockResolvedValue(answer({ mode: 'on', catalogue: { stale: false, updated_at: null, on_sale: 3 } }))
    vi.spyOn(api, 'genres').mockResolvedValue(answer({ counts: { meadow: 3 }, unplaced: 0 }))
    const { default: fresh } = await import('../stores/useShopStore') // nothing was asked before
    const stop = fresh.getState().start()
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('offline'))
    expect(fresh.getState().health).toBe('silent')
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fresh.getState().health).toBe('ok')
    stop()
  })

  it('knows that the counts did not arrive, and asks for them again soon', async () => {
    vi.useFakeTimers()
    const answer = (data) => ({ outcome: 'answer', data })
    vi.spyOn(shopApi, 'status').mockResolvedValue(answer({ mode: 'on', catalogue: { stale: false, updated_at: null, on_sale: 3 } }))
    vi.spyOn(shopApi, 'genres').mockResolvedValueOnce({ outcome: 'silent', reason: 'server' }).mockResolvedValue(answer({ counts: { meadow: 3 }, unplaced: 0 }))
    const stop = state().start()
    await vi.advanceTimersByTimeAsync(0)
    expect(state()).toMatchObject({ counted: false, total: 3 })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(state()).toMatchObject({ counted: true, counts: { meadow: 3 } })
    stop()
  })

  it('does not ask when the shop is off', async () => {
    useShopStore.setState({ mode: 'off', shopMode: 'off' })
    expect(await state().check([1001])).toBe(null)
    expect(live).not.toHaveBeenCalled()
  })
})
