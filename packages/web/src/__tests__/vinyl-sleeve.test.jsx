// What the shop says of the record in front decides its sleeve, and whether a disc stands beside it.
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopApi } from '../lib/shopApi'
import useShopStore, { FIRST } from '../stores/useShopStore'
import useStore from '../stores/useStore'
import { forgetSeen } from '../shop/seen'
import Stop from '../shell/Stop'
import * as data from './fixtures'

const empty = useStore.getState()
const size = [window.innerWidth, window.innerHeight]
const shelf = [data.record(1, { format: '12"', image: { thumb: 'small.jpg', large: 'large.jpg' } })]
const answer = (more) => ({ outcome: 'answer', data: { sku: 'ZZT001', assets: {}, tracklist: [], ...more } })
const says = (more) => vi.spyOn(shopApi, 'vinyl').mockResolvedValue(answer(more))
const see = (selector) => document.querySelector(selector)
const sleeve = () => see('[data-part="RecordSleeve"] img')?.getAttribute('src')
const shows = (look) => vi.waitFor(look, { timeout: 4000 })

beforeEach(() => {
  forgetSeen()
  useStore.setState({
    ...empty, map: data.map, details: data.details, cities: data.cities, index: 0, sku: 'ZZT001', page: null,
    stop: { kind: 'genre', id: 'meadow', title: 'Meadow', skus: ['ZZT001'], sel: false, tracks: null },
  })
  useShopStore.setState({ ...FIRST, basket: [], sent: [], offers: {}, ready: true, mode: 'on', shopMode: 'on' })
  vi.spyOn(shopApi, 'inStock').mockResolvedValue({ outcome: 'answer', data: { total: 1, items: shelf, next: null, stale: false } })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  ;[window.innerWidth, window.innerHeight] = size
})

describe.each([['a phone', 390, 844, '.vinyl-expand'], ['a computer', 1280, 720, '.vinyl-paper']])('on %s', (_, width, height, disc) => {
  beforeEach(() => { [window.innerWidth, window.innerHeight] = [width, height] })

  it('a flat record is its photo alone', async () => {
    says({ viewer_state: 'still_image', assets: { still: 'mockup.png' } })
    render(<Stop />)
    await shows(() => expect(sleeve()).toBe('mockup.png'))
    expect(see('[data-part="Vinyl"]')).toBeNull()
    expect(see('.pressing-row')).not.toBeNull()
  })

  it('shows nothing of a disc before the shop has answered', async () => {
    let tell
    const asked = vi.spyOn(shopApi, 'vinyl').mockReturnValue(new Promise((done) => { tell = done }))
    render(<Stop />)
    await shows(() => expect(asked).toHaveBeenCalledTimes(1))
    expect(see('.pressing-row')).not.toBeNull()
    expect(see(disc)).toBeNull()
    tell(answer())
    await shows(() => expect(see(disc)).not.toBeNull())
  })

  it('keeps the disc and the picture of the list when the shop does not answer', async () => {
    vi.spyOn(shopApi, 'vinyl').mockResolvedValue({ outcome: 'silent', reason: 'server' })
    render(<Stop />)
    await shows(() => expect(see(disc)).not.toBeNull())
    expect(sleeve()).toBe('large.jpg')
  })
})

describe('the sleeve in front', () => {
  it('is the cut picture, and the one of the list when that does not load', async () => {
    says({ assets: { cover_front: 'cut.jpg' } })
    render(<Stop />)
    await shows(() => expect(sleeve()).toBe('cut.jpg'))
    fireEvent.error(see('[data-part="RecordSleeve"] img'))
    expect(sleeve()).toBe('large.jpg')
    fireEvent.error(see('[data-part="RecordSleeve"] img'))
    expect(sleeve()).toBeUndefined()
  })

  it('is the label of a bare record in the paper of the shop', async () => {
    says({ assets: { label_a: 'label.png' }, display_sleeve: { sleeve_colour: 'kraft', holes_mode: 'two' } })
    render(<Stop />)
    await shows(() => expect(see('.cover[data-paper="kraft"]')).not.toBeNull())
    expect(sleeve()).toBe('label.png')
    expect(see('[data-part="Vinyl"]')).not.toBeNull()
    fireEvent.error(see('[data-part="RecordSleeve"] img'))
    expect(sleeve()).toBe('large.jpg')
    expect(see('.cover[data-paper]')).toBeNull()
  })
})
