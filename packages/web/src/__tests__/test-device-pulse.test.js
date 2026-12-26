import { describe, expect, it, vi } from 'vitest'
import { layoutOf } from '../hooks/useDevice'
import { pulse } from '../lib/pulse'

describe('layoutOf', () => {
  it.each([
    [390, 844, 'portrait'], [320, 568, 'portrait'], [900, 700, 'portrait'],
    [844, 390, 'sideways'], [560, 320, 'sideways'],
    [1440, 900, 'computer'], [1024, 480, 'computer'],
    [360, 225, 'small'], [320, 256, 'small'], [500, 400, 'small'],
  ])('%i x %i is %s', (width, height, layout) => expect(layoutOf(width, height)).toBe(layout))
})

describe('pulse', () => {
  it('sends one word for an event of the contract, and stops when there is no route', async () => {
    const fetched = vi.fn(async () => ({ status: 204 }))
    vi.stubGlobal('fetch', fetched)
    pulse('listen')
    pulse('anything else')
    expect(fetched).toHaveBeenCalledOnce()
    expect(fetched).toHaveBeenCalledWith('/api/pulse', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"event":"listen"}', keepalive: true,
    })
    fetched.mockResolvedValue({ status: 404 })
    pulse('handoff')
    await new Promise((done) => setTimeout(done))
    pulse('handoff')
    expect(fetched).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
})
