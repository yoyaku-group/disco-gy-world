import { afterEach, describe, expect, it, vi } from 'vitest'
import { ask, shopApi } from '../lib/shopApi'

const answers = (status, body) => vi.fn(async () => new Response(body, { status }))
// A route that never answers: only the abort signal ends it.
const never = () => vi.fn((_, { signal }) => new Promise((_done, fail) => {
  signal.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')))
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('shopApi', () => {
  it('gives the data of an answer', async () => {
    vi.stubGlobal('fetch', answers(200, '{"mode":"on"}'))
    expect(await shopApi.status()).toEqual({ outcome: 'answer', data: { mode: 'on' } })
  })

  it.each([404, 422])('says it was refused on %i', async (status) => {
    vi.stubGlobal('fetch', answers(status, '{}'))
    expect(await shopApi.record('x')).toEqual({ outcome: 'refused', status })
  })

  it('says the shop is silent on 503, on a broken answer and on a broken network', async () => {
    vi.stubGlobal('fetch', answers(503, '{"error":"shop_unreachable"}'))
    expect(await shopApi.live([1])).toEqual({ outcome: 'silent', reason: 'server' })
    vi.stubGlobal('fetch', answers(200, '<html>'))
    expect(await shopApi.genres()).toEqual({ outcome: 'silent', reason: 'unreadable' })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await shopApi.status()).toEqual({ outcome: 'silent', reason: 'network' })
  })

  it('asks once more when the browser dropped the question', async () => {
    const fetch = answers(200, '{"mode":"on"}')
    fetch.mockImplementationOnce(async () => { throw new TypeError('Load failed') })
    vi.stubGlobal('fetch', fetch)
    expect(await shopApi.status()).toEqual({ outcome: 'answer', data: { mode: 'on' } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('waits and asks again when the server takes no more questions for now', async () => {
    vi.useFakeTimers()
    const fetch = answers(429, '{}')
    vi.stubGlobal('fetch', fetch)
    const asked = shopApi.status()
    fetch.mockImplementationOnce(async () => new Response('{}', { status: 429 }))
    fetch.mockImplementationOnce(async () => new Response('{"mode":"on"}', { status: 200 }))
    await vi.advanceTimersByTimeAsync(1200)
    await vi.advanceTimersByTimeAsync(2400)
    expect(await asked).toEqual({ outcome: 'answer', data: { mode: 'on' } })
    fetch.mockClear()
    const refused = shopApi.status()
    await vi.advanceTimersByTimeAsync(3600)
    expect(await refused).toEqual({ outcome: 'refused', status: 429 })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('gives up after 6 seconds', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', never())
    const asked = shopApi.live([1])
    await vi.advanceTimersByTimeAsync(6000)
    expect(await asked).toEqual({ outcome: 'silent', reason: 'timeout' })
  })

  it('can be cancelled by the caller', async () => {
    vi.stubGlobal('fetch', never())
    const given = new AbortController()
    const asked = ask('/api/shop/status', { signal: given.signal })
    given.abort()
    await expect(asked).rejects.toMatchObject({ name: 'AbortError' })
    await expect(ask('/api/shop/status', { signal: given.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('encodes references and leaves out what is not asked', async () => {
    const fetched = answers(200, '{}')
    vi.stubGlobal('fetch', fetched)
    await shopApi.record('9/Z')
    await shopApi.tracks('A B#')
    await shopApi.inStock({ genre: 'rise&drift', q: undefined, state: 'buy', limit: 20 })
    await shopApi.live([1001, '1002'])
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([
      '/api/shop/record/9%2FZ',
      '/api/shop/tracks/A%20B%23',
      '/api/shop/in-stock?genre=rise%26drift&state=buy&limit=20',
      '/api/shop/live?ids=1001,1002',
    ])
  })
})
