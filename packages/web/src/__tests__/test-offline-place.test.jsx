// A place keeps its records when the network is gone, and sound always has a pause.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import { setLang } from '../lib/words'
import { useStopRecords } from '../shop/records'
import { forgetSeen, rememberRow, rowOf } from '../shop/seen'
import Stop from '../shell/Stop'
import PlayerStrip from '../player/PlayerStrip'
import { record } from './fixtures'
import * as data from './fixtures'

const empty = useStore.getState()

beforeEach(() => {
  setLang('en')
  forgetSeen()
  useStore.setState({ ...empty, map: data.map, details: data.details, cities: data.cities })
  useShopStore.setState({ ...FIRST, basket: [], sent: [], offers: {}, ready: true, mode: 'on', shopMode: 'on' })
  usePlayerStore.setState({ current: null, record: null, status: 'off', time: 0, length: 0, place: null })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  usePlayerStore.setState({ current: null, record: null, status: 'off', time: 0, length: 0, place: null })
})

const stopOf = (skus = ['ZZT001', 'ZZT002']) => (
  { kind: 'genre', id: 'meadow', title: 'Meadow', skus, sel: false, tracks: null }
)

describe('a place opened again without the network', () => {
  it('keeps the records that were there, and asks again behind', async () => {
    const both = [record(1), record(2)]
    const stop = stopOf()
    useStore.setState({ stop, index: 0, sku: 'ZZT001', page: null })
    const inStock = vi.spyOn(shopApi, 'inStock').mockResolvedValueOnce({
      outcome: 'answer', data: { total: 2, items: both, next: null, stale: false },
    })
    const first = renderHook(() => useStopRecords(stop))
    await vi.waitFor(() => expect(first.result.current.status).toBe('ok'))
    expect(first.result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT002'])
    first.unmount()

    inStock.mockResolvedValue({ outcome: 'silent', reason: 'network' })
    const again = renderHook(() => useStopRecords(stop))
    expect(again.result.current.status).toBe('ok')
    expect(again.result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT002'])
    await vi.waitFor(() => expect(inStock).toHaveBeenCalledTimes(2))
    await act(async () => { await Promise.resolve() })
    expect(again.result.current.status).toBe('ok')
    expect(again.result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT002'])
  })

  it('keeps a bounded number of rows in memory', () => {
    const row = { records: [record(1)], total: 1, next: null }
    for (let i = 0; i < 40; i += 1) rememberRow(`genre|place-${i}`, row)
    expect(rowOf('genre|place-0')).toBeNull()
    expect(rowOf('genre|place-39')).toBe(row)
    let kept = 0
    for (let i = 0; i < 40; i += 1) if (rowOf(`genre|place-${i}`)) kept += 1
    expect(kept).toBeLessThanOrEqual(24)
  })
})

describe('sound that plays always has its pause', () => {
  const show = (stop) => useStore.setState({ stop, index: 0, sku: 'ZZT001', page: null, sound: false })
  const sound = () => usePlayerStore.setState({
    current: { sku: 'ZZT001', k: 0 }, record: record(1), status: 'playing', time: 1, length: 60, place: null,
  })

  it('shows the pause on a place whose list did not load', async () => {
    vi.spyOn(shopApi, 'inStock').mockResolvedValue({ outcome: 'silent', reason: 'network' })
    show(stopOf(['ZZT001']))
    sound()
    const view = render(<><Stop /><PlayerStrip /></>)
    await vi.waitFor(() => expect(document.querySelector('.stop-failed')).not.toBeNull())
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    view.unmount()
  })

  it('leaves the pause to the dock while the dock shows that record', async () => {
    vi.spyOn(shopApi, 'inStock').mockResolvedValue({
      outcome: 'answer', data: { total: 2, items: [record(1), record(2)], next: null, stale: false },
    })
    show(stopOf())
    sound()
    render(<><Stop /><PlayerStrip /></>)
    await vi.waitFor(() => expect(document.querySelector('[data-part="RecordSheet"]')).not.toBeNull())
    expect(document.querySelector('[data-part="PlayerStrip"]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })
})
