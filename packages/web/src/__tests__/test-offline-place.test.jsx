// Without the network, a place keeps the records it had, and sound that plays keeps its pause.
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import { useStopRecords } from '../shop/records'
import { openRecord } from '../shop/openRecord'
import { endsWith, forgetSeen } from '../shop/seen'
import Stop from '../shell/Stop'
import PlayerStrip from '../player/PlayerStrip'
import { record } from './fixtures'
import * as data from './fixtures'

const STOP = { kind: 'genre', id: 'meadow', title: 'Meadow', skus: ['ZZT001', 'ZZT002'], sel: false, tracks: null }
const HERE = { outcome: 'answer', data: { total: 2, items: [record(1), record(2)], next: null, stale: false } }
const GONE = { outcome: 'silent', reason: 'network' }
const empty = useStore.getState()
const quiet = usePlayerStore.getState()

beforeEach(() => {
  forgetSeen()
  useStore.setState({
    ...empty, map: data.map, details: data.details, cities: data.cities, stop: STOP, index: 0, sku: 'ZZT001', page: null,
  })
  useShopStore.setState({ ...FIRST, basket: [], sent: [], offers: {}, ready: true, mode: 'on', shopMode: 'on' })
  usePlayerStore.setState(quiet)
})
afterEach(() => vi.restoreAllMocks())

describe('a place opened again', () => {
  it('shows the records it had, and keeps them when no answer comes', async () => {
    const inStock = vi.spyOn(shopApi, 'inStock').mockResolvedValue(HERE)
    const skus = (hook) => hook.result.current.records.map((r) => r.sku)
    const first = renderHook(() => useStopRecords(STOP))
    await vi.waitFor(() => expect(skus(first)).toEqual(['ZZT001', 'ZZT002']))
    first.unmount()

    inStock.mockResolvedValue(GONE)
    const again = renderHook(() => useStopRecords(STOP))
    expect(skus(again)).toEqual(['ZZT001', 'ZZT002'])
    expect(inStock).toHaveBeenCalledTimes(2)
    await act(async () => {})
    expect(again.result.current.status).toBe('ok')
    expect(skus(again)).toEqual(['ZZT001', 'ZZT002'])
  })

  const page = (...ns) => ({ outcome: 'answer', data: { total: 9, items: ns.map((n) => record(n)), next: null, stale: false } })
  const inFront = () => useStore.getState().sku

  it.each([
    ['keeps in front the record that the visitor has reached', 2, page(4, 1), ['ZZT004', 'ZZT001', 'ZZT003'], 'ZZT003'],
    ['goes on to the next record when the first is sold and nothing was tapped', 0, page(2, 3), ['ZZT002', 'ZZT003'], 'ZZT002'],
  ])('%s', async (_, steps, now, row, front) => {
    const inStock = vi.spyOn(shopApi, 'inStock').mockResolvedValue(page(1, 2, 3))
    const first = render(<Stop />)
    await vi.waitFor(() => expect(useStore.getState().stop.skus).toHaveLength(3))
    first.unmount()

    let answer
    inStock.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    act(() => useStore.setState({ stop: { ...STOP, skus: [] }, index: 0, sku: null }))
    render(<Stop />)
    for (let i = 0; i < steps; i += 1) act(() => useStore.getState().step(1))
    expect(inFront()).toBe(`ZZT00${steps + 1}`)
    await act(async () => answer(now))
    expect(useStore.getState().stop.skus).toEqual(row)
    expect(inFront()).toBe(front)
  })

  it('opens the record that was tapped in a list that has grown since', async () => {
    vi.spyOn(shopApi, 'inStock').mockResolvedValue(page(1, 2))
    const open = async (n, ...ns) => {
      act(() => useStore.setState({ stop: null, page: { name: 'stock', q: 'new' } }))
      act(() => openRecord(record(n), ns.map((i) => record(i))))
      const place = render(<Stop />)
      await act(async () => {})
      expect(inFront()).toBe(`ZZT00${n}`)
      place.unmount()
    }
    endsWith({ sort: 'new' }, page(1, 2).data)
    endsWith({ sort: 'new' }, page(1, 2, 3, 4, 5).data)
    await open(1, 1, 2)
    await open(4, 1, 2, 3, 4, 5)
  })
})

describe('the pause of a record that plays', () => {
  const pauses = () => screen.getAllByRole('button', { name: 'Pause' }).map((b) => b.closest('[data-part]').dataset.part)
  beforeEach(() => usePlayerStore.setState({
    current: { sku: 'ZZT001', k: 0 }, record: record(1), status: 'playing', time: 1, length: 60,
  }))

  it('is in the strip when the records of its place did not load', async () => {
    vi.spyOn(shopApi, 'inStock').mockResolvedValue(GONE)
    render(<><Stop /><PlayerStrip /></>)
    await vi.waitFor(() => expect(document.querySelector('.stop-failed')).not.toBeNull())
    expect(pauses()).toEqual(['PlayerStrip'])
  })

  it('is in the dock alone once they are there', async () => {
    vi.spyOn(shopApi, 'inStock').mockResolvedValue(HERE)
    render(<><Stop /><PlayerStrip /></>)
    await vi.waitFor(() => expect(pauses()).toEqual(['PlayButton']))
  })
})
