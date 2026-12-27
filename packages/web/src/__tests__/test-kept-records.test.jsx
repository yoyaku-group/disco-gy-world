import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as first from '../first'
import { shopApi } from '../lib/shopApi'
import { useStopRecords } from '../shop/records'
import { forgetSeen } from '../shop/seen'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { record } from './fixtures'

// The first row of a shared genre link is read by first.js before the app arrives: the
// screen that opens shows its records at once, never a place that is still loading.
const PATH = '/api/shop/in-stock?genre=techno&state=buy&limit=20'

/** first.js asks at the load of the page: here the shop answers the list of techno. */
async function answered(data) {
  vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(String(url) === PATH ? data : {}))))
  first.askFirst({ search: '?genre=techno' }, null)
  await new Promise((done) => setTimeout(done, 0))
}

beforeEach(() => {
  forgetSeen()
  useShopStore.setState({ ...FIRST, offers: {}, epoch: 0 })
  useStore.setState({ stop: { kind: 'genre', id: 'techno', skus: [], tracks: [] }, page: null, index: 0, sku: null })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useStore.setState({ stop: null })
})

describe('a row that came with the page', () => {
  it('is there on the first render, without asking the shop again', async () => {
    await answered({ items: [record(2, { has_audio: false }), record(1), record(3)], total: 3, next: null, stale: false })
    const inStock = vi.spyOn(shopApi, 'inStock').mockImplementation(() => new Promise(() => {}))
    const { result, unmount } = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(result.current.status).toBe('ok')
    expect(result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT003', 'ZZT002'])
    expect(result.current).toMatchObject({ total: 3, goesOn: false })
    expect(inStock).not.toHaveBeenCalled()
    unmount()
  })

  it('is left to the shop when the address asks for a record that is not in it', async () => {
    await answered({ items: [record(1), record(2)], total: 2, next: null, stale: false })
    const inStock = vi.spyOn(shopApi, 'inStock').mockImplementation(() => new Promise(() => {}))
    useStore.setState({ sku: 'ZZT099' })
    const { result, unmount } = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(result.current.status).toBe('loading')
    expect(inStock).toHaveBeenCalledTimes(1)
    unmount()
  })

  describe('and the shared record from further down that genre', () => {
    const ONE = '/api/shop/record/ZZT099'
    const list = { items: Array.from({ length: 20 }, (_, i) => record(i, { sku: `P${i}` })), total: 90, next: 'c', stale: false }
    const whole = ['ZZT099', ...list.items.map((r) => r.sku)]
    const one = { record: record(99, { sku: 'ZZT099', image: { thumb: null, large: 'https://shop.invalid/99.jpg' } }) }
    const open = async (answers) => {
      document.head.replaceChildren()
      vi.stubGlobal('fetch', vi.fn(async (url) => {
        const answer = await (answers[String(url)] ?? {})
        return new Response(JSON.stringify(answer))
      }))
      first.askFirst({ search: '?genre=techno&record=ZZT099' }, null)
      await vi.waitFor(() => expect(first.arrived(PATH)).toBeDefined())
      useStore.setState({ sku: 'ZZT099' })
    }
    const row = ({ result }) => result.current.records.map((r) => r.sku)
    const pictures = () => [...document.head.querySelectorAll('link[rel="preload"]')].map((l) => l.href)

    it('are on the first render, that record in front, without another question', async () => {
      await open({ [PATH]: list, [ONE]: one })
      await vi.waitFor(() => expect(pictures()).toEqual(['https://shop.invalid/99.jpg']))
      const hook = renderHook(() => useStopRecords(useStore((s) => s.stop)))
      expect(hook.result.current).toMatchObject({ status: 'ok', total: 90, goesOn: true })
      expect(row(hook)).toEqual(whole)
      expect(fetch).toHaveBeenCalledTimes(5) // the map, status, genres, the list, the record
      hook.unmount()
    })

    it('leave no old answer behind when a reload further down the row reads a longer list', async () => {
      const longer = PATH.replace('limit=20', 'limit=40')
      await open({ [PATH]: list, [ONE]: one, [longer]: { ...list, items: [...list.items, one.record], next: null } })
      useStore.setState({ index: 20 })
      const hook = renderHook(() => useStopRecords(useStore((s) => s.stop)))
      await vi.waitFor(() => expect(row(hook)).toHaveLength(21))
      expect(first.early(ONE)).toBeUndefined()
      hook.unmount()
    })

    it('are waited for, not asked again, when the app is faster than one of them', async () => {
      let send
      await open({ [PATH]: list, [ONE]: new Promise((done) => { send = done }) })
      const hook = renderHook(() => useStopRecords(useStore((s) => s.stop)))
      expect(hook.result.current.status).toBe('loading')
      send(one)
      await vi.waitFor(() => expect(row(hook)).toEqual(whole))
      expect(fetch).toHaveBeenCalledTimes(5)
      hook.unmount()
    })
  })

  it('is asked again when the visitor comes back to the genre, and what has sold leaves it', async () => {
    await answered({ items: [record(1), record(2)], total: 2, next: null, stale: false })
    const one = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(one.result.current.status).toBe('ok')
    one.unmount()
    const inStock = vi.spyOn(shopApi, 'inStock').mockResolvedValue({
      outcome: 'answer', data: { items: [record(2)], total: 1, next: null, stale: false },
    })
    const two = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(two.result.current.records.map((r) => r.sku)).toEqual(['ZZT001', 'ZZT002'])
    expect(inStock).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(two.result.current.records.map((r) => r.sku)).toEqual(['ZZT002']))
    two.unmount()
  })

  it('is taken once: early has nothing left for that path', async () => {
    await answered({ items: [record(1), record(2)], total: 2, next: null, stale: false })
    const { unmount } = renderHook(() => useStopRecords(useStore((s) => s.stop)))
    expect(first.early(PATH)).toBeUndefined()
    unmount()
  })

  it('leaves an answer still on its way to early', async () => {
    const sent = new Promise(() => {})
    vi.stubGlobal('fetch', vi.fn((url) => (String(url) === PATH ? sent : Promise.resolve(new Response('{}')))))
    first.askFirst({ search: '?genre=techno' }, null)
    expect(first.arrived(PATH)).toBeUndefined()
    expect(first.early(PATH)).toBe(sent)
  })

  it('says nothing without a place', () => {
    useStore.setState({ stop: null })
    const { result, unmount } = renderHook(() => useStopRecords(null))
    expect(result.current.status).toBe('loading')
    expect(result.current.records).toEqual([])
    unmount()
  })
})
