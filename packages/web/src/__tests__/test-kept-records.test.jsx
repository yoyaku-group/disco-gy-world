import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import { keep } from '../shop/front'
import { useStopRecords } from '../shop/records'
import { forgetSeen } from '../shop/seen'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { record } from './fixtures'

// The first row of a shared genre link is read by first.js before the app arrives: the
// screen that opens shows its records at once, never a place that is still loading.
const PATH = '/api/shop/in-stock?genre=techno&state=buy&limit=20'

beforeEach(() => {
  forgetSeen()
  useShopStore.setState({ ...FIRST, offers: {}, epoch: 0 })
  useStore.setState({ stop: { kind: 'genre', id: 'techno', skus: [], tracks: [] }, page: null, index: 0, sku: null })
})

afterEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ stop: null })
})

describe('a row that came with the page', () => {
  it('is there on the first render, without asking the shop again', () => {
    const inStock = vi.spyOn(shopApi, 'inStock').mockImplementation(() => new Promise(() => {}))
    const items = [record(2, { has_audio: false }), record(1), record(3)]
    keep(PATH, { items, total: 3, next: null, stale: false })
    const { result, unmount } = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(result.current.status).toBe('ok')
    expect(result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT002', 'ZZT003'])
    expect(result.current).toMatchObject({ total: 3, goesOn: false })
    expect(inStock).not.toHaveBeenCalled()
    unmount()
  })

  it('is left to the shop when the address asks for a record that is not in it', () => {
    vi.spyOn(shopApi, 'inStock').mockImplementation(() => new Promise(() => {}))
    keep(PATH, { items: [record(1), record(2)], total: 2, next: null, stale: false })
    useStore.setState({ sku: 'ZZT099' })
    const { result, unmount } = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(result.current.status).toBe('loading')
    unmount()
  })

  it('says nothing without a place', () => {
    useStore.setState({ stop: null })
    const { result, unmount } = renderHook(() => useStopRecords(null))
    expect(result.current.status).toBe('loading')
    expect(result.current.records).toEqual([])
    unmount()
  })
})
