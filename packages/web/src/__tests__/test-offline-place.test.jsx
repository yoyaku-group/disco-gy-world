// Without the network, a place keeps the records it had, and sound that plays keeps its pause.
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import { useStopRecords } from '../shop/records'
import { forgetSeen } from '../shop/seen'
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
