import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import PlaceText from '../panels/PlaceText'
import RecordShopsPage from '../panels/RecordShopsPage'
import ShareButton from '../panels/ShareButton'
import WalkList from '../panels/WalkList'
import WalkPage from '../panels/WalkPage'
import WhereNext from '../panels/WhereNext'
import { useNote } from '../lib/announce'
import { setLang } from '../lib/words'
import * as data from './fixtures'

const empty = useStore.getState()
const world = { map: data.map, details: data.details, cities: data.cities }
const walk = data.details.walks[0]
const stopAt = (kind, id, more) => ({ kind, id, title: id, skus: [], sel: false, ...more })
const text = () => document.body.textContent
const shop = (counts, more) => useShopStore.setState({ mode: 'on', health: 'ok', total: 1, counts, ...more })
const button = (name) => screen.queryByRole('button', { name })

beforeEach(() => {
  useStore.setState({ ...empty, ...world, trail: [], heard: [] }, true)
  shop({})
})
afterEach(() => {
  cleanup()
  useShopStore.setState({ counts: {}, total: null, mode: 'off' })
  useNote.setState({ note: null })
  setLang('en')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('where next', () => {
  const next = data.details.genres.meadow.next[0]

  it('gives the reason of the data beside its place, and opens it with sound', () => {
    const open = vi.fn()
    useStore.setState({ open })
    shop({ [next.to]: 2 })
    render(<WhereNext stop={stopAt('genre', 'meadow')} />)
    const row = document.querySelector('.wn-row')
    expect(row.textContent).toContain('2 in stock')
    expect(row.textContent).toContain(next.reason)
    fireEvent.click(row)
    expect(open).toHaveBeenCalledWith({ kind: 'genre', id: next.to }, { sound: true, walk: null })
  })

  it('offers three places with records when there are none here', () => {
    shop({ harbour: 1, signal: 4, deepquay: 2, copper: 3 })
    render(<WhereNext stop={stopAt('genre', 'saltdisco')} none />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No Salt Disco in stock today')
    expect(document.querySelectorAll('.wn-row')).toHaveLength(3)
    expect(button('Hear the selection')).not.toBeNull()
  })

  it('puts the selection first in a genre without records while purchase is off, and shows no number', () => {
    shop({ harbour: 1, signal: 4, deepquay: 2, copper: 3 }, { mode: 'off' })
    render(<WhereNext stop={stopAt('genre', 'saltdisco')} none />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Listening only')
    expect(button('Hear the selection').className).toContain('btn-dark')
    expect(text()).toContain('The closest places with records')
    const names = [...document.querySelectorAll('.wn-row .wn-name')].map((e) => e.textContent)
    expect(names).toHaveLength(3)
    const stocked = ['harbour', 'signal', 'deepquay', 'copper'].map((slug) => data.map.genres.find((g) => g.slug === slug).name)
    for (const name of names) expect(stocked).toContain(name)
    expect(text()).not.toContain('in stock')
  })

  it('leads from a hill without records where its links go, before the hills that only stand beside it', () => {
    shop({ harbour: 1, latetide: 1, newcarnival: 1, echolantern: 1 })
    render(<WhereNext stop={stopAt('genre', 'saltdisco')} none />)
    const link = data.details.genres.saltdisco.next.find(({ to }) => to === 'echolantern')
    const rows = [...document.querySelectorAll('.wn-row')].map((row) => row.textContent)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('Echo Lantern')
    expect(rows[0]).toContain(`Led to Salt Disco: ${link.reason}`)
  })

  it('says in French too that an artist or a label has nothing in stock', () => {
    setLang('fr')
    for (const kind of ['artist', 'label']) {
      render(<WhereNext stop={stopAt(kind, 'Nora Plume')} none />)
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Nora Plume\u00a0: rien en stock aujourd’hui')
      cleanup()
    }
  })

  it('says nothing about stock while the shop has not answered', () => {
    shop({}, { health: 'silent' })
    render(<WhereNext stop={stopAt('genre', 'saltdisco')} none />)
    expect(text()).not.toMatch(/in stock|Listening only/)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Where next?')
  })

  it('offers the record shops of a city, without stock as well', () => {
    const openPage = vi.fn()
    useStore.setState({ openPage })
    render(<WhereNext stop={stopAt('city', 'orrin')} none />)
    expect(text()).toContain('Nothing in stock today for the sounds of Orrin')
    fireEvent.click(screen.getByRole('button', { name: /Record shops near Orrin/ }))
    expect(openPage).toHaveBeenCalledWith({ name: 'shops', id: 'orrin' })
  })

  it('goes back to a list of records, not to a record that a link opened alone', async () => {
    useStore.setState({ from: 'Newest' })
    render(<WhereNext stop={stopAt('list', 'list', { skus: ['ZZT001', 'ZZT002'] })} />)
    expect((await screen.findByRole('button', { name: /^Back to Newest/ })).textContent).toContain('2 records')
    cleanup()
    useStore.setState({ from: 'Map' })
    render(<WhereNext stop={stopAt('list', 'record', { skus: ['ZZT001'] })} />)
    await screen.findByRole('heading', { name: 'Where next?' })
    expect(button(/^Back to/)).toBeNull()
  })

  it('lets a failed map be asked again', () => {
    const loadMap = vi.fn(async () => null)
    useStore.setState({ map: null, loadMap })
    vi.useFakeTimers()
    render(<WhereNext stop={stopAt('genre', 'meadow')} />)
    expect(document.querySelector('.where-next [role="status"]').textContent).toBe('Loading')
    act(() => vi.advanceTimersByTime(6000))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(loadMap).toHaveBeenCalledTimes(2)
  })
})

describe('a walk', () => {
  it('shows its numbered stops, and starts where there is a record', () => {
    const open = vi.fn()
    useStore.setState({ open })
    shop({ [walk.stops[1].genre]: 3 })
    render(<WalkPage page={{ name: 'walk', id: walk.id }} />)
    expect(document.querySelectorAll('.walk-stops li')).toHaveLength(walk.stops.length)
    fireEvent.click(button('Start this walk'))
    expect(open).toHaveBeenLastCalledWith(
      { kind: 'genre', id: walk.stops[1].genre }, { sound: true, walk: { id: walk.id, i: 1 } },
    )
    fireEvent.click(document.querySelector('.walk-stops button'))
    expect(open.mock.lastCall[1].sound).toBe(false)
  })

  it('says when the address holds none, and what an empty own walk is', () => {
    const view = render(<WalkPage page={{ name: 'walk', id: 'path', q: 'nonsense' }} />)
    expect(text()).toContain('This walk could not be read.')
    view.unmount()
    render(<WalkPage page={{ name: 'walk', id: 'mine' }} />)
    expect(text()).toContain('Tap a place on the map. Your walk keeps it here.')
    expect(button(/Share/)).toBeNull()
  })

  it('is counted in the menu only when the shop has told', () => {
    shop({ [walk.stops[0].genre]: 1 })
    render(<WalkList />)
    expect(text()).toContain(`${walk.stops.length} stops, 1 with records in stock`)
    act(() => shop({}, { mode: 'off' }))
    expect(text()).not.toContain('in stock')
  })
})

describe('record shops', () => {
  const page = { name: 'shops', id: 'portamber' }
  const credit = () => screen.queryByRole('link', { name: '© OpenStreetMap contributors' })
  const answer = (body, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))

  it('lists what the open map holds, with its credit and no phone', async () => {
    answer({ total: 3, shops: [
      { id: 1, name: 'Invented Wax', address: 'Quay Street 1', phone: '0000000000', website: 'wax.example' },
      { id: 2, name: 'Other', city: 'Port Amber', website: 'javascript:alert(1)' },
    ] })
    render(<RecordShopsPage page={page} />)
    expect(credit()).not.toBeNull()
    expect(await screen.findByText('Invented Wax')).toBeTruthy()
    expect(text()).toContain('3 on OpenStreetMap, closest first. Check the hours before you go.')
    expect(text()).toContain('The closest 2 are listed.')
    expect(text()).not.toContain('0000000000')
    expect([...document.querySelectorAll('li a')].map((a) => a.href)).toEqual(['https://wax.example/'])
    const city = data.cities.cities.find((c) => c.id === 'portamber')
    expect(fetch.mock.calls[0][0]).toBe(`/api/shops?lat=${city.lat}&lng=${city.lng}&radius=15&limit=100`)
  })

  it('says when there is none', async () => {
    answer({ total: 0, shops: [] })
    render(<RecordShopsPage page={page} />)
    expect(await screen.findByText(/OpenStreetMap shows no record shop within 15 km of Port Amber\./)).toBeTruthy()
    expect(credit()).not.toBeNull()
  })

  it('can be asked again after a failure', async () => {
    answer({}, 500)
    render(<RecordShopsPage page={page} />)
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(text()).toContain('This list did not load.')
    expect(credit()).not.toBeNull()
    answer({ total: 1, shops: [{ id: 1, name: 'Invented Wax' }] })
    fireEvent.click(again)
    expect(await screen.findByText('Invented Wax')).toBeTruthy()
  })

  it('says when the city is not on the map', () => {
    render(<RecordShopsPage page={{ name: 'shops', id: 'nowhere' }} />)
    expect(text()).toContain('This city is not on the map.')
  })
})

describe('share', () => {
  const target = { kind: 'genre', id: 'meadow', title: 'Meadow' }
  const url = `${window.location.origin}/genre/meadow`
  const press = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Share' })) })
  const device = (more) => vi.stubGlobal('navigator', { onLine: true, ...more })

  it('uses the sheet of the phone, and stays quiet when it is closed', async () => {
    const share = vi.fn(async () => { throw new DOMException('closed', 'AbortError') })
    const writeText = vi.fn()
    device({ share, clipboard: { writeText } })
    render(<ShareButton target={target} />)
    await press()
    expect(share).toHaveBeenCalledWith({ title: 'Meadow, Disco World', url })
    expect(writeText).not.toHaveBeenCalled()
    expect(useNote.getState().note).toBeNull()
  })

  it('copies the link where there is no sheet, for three seconds of notice', async () => {
    const writeText = vi.fn(async () => {})
    device({ clipboard: { writeText } })
    vi.useFakeTimers()
    render(<ShareButton target={target} />)
    await press()
    expect(writeText).toHaveBeenCalledWith(url)
    expect(useNote.getState().note.text).toBe('Link copied')
    act(() => vi.advanceTimersByTime(3000))
    expect(useNote.getState().note).toBeNull()
  })

  it('says when the link could not be copied', async () => {
    device({})
    render(<ShareButton target={target} />)
    await press()
    expect(useNote.getState().note.text).toBe('The link was not copied.')
  })

  // The browsers inside Instagram and Facebook on Android: no sheet, and this refusal.
  it('copies the older way where the browser refuses the clipboard', async () => {
    device({ clipboard: { writeText: async () => { throw new DOMException('Write permission denied.', 'NotAllowedError') } } })
    let copied
    document.execCommand = vi.fn(() => { copied = document.activeElement.value; return true })
    render(<ShareButton target={target} />)
    screen.getByRole('button', { name: 'Share' }).focus()
    await press()
    delete document.execCommand
    expect(copied).toBe(url)
    expect(useNote.getState().note.text).toBe('Link copied')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Share' }))
  })

  it('is not there without an address', () => {
    render(<ShareButton target={{ kind: 'artist', id: 'Nora Plume', title: 'Nora Plume' }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('about a genre', () => {
  const genre = data.map.genres.find((g) => data.details.genres[g.slug]?.birthplace && data.details.genres[g.slug]?.text)
  const family = data.map.families.find((f) => f.id === genre.family).name

  it('gives its family, its period, its birthplace and its text', () => {
    render(<PlaceText stop={stopAt('genre', genre.slug)} />)
    expect(text()).toContain(`${family}, ${genre.period}`)
    expect(text()).toContain(`Birthplace: ${data.details.genres[genre.slug].birthplace}`)
    expect(text()).toContain(data.details.genres[genre.slug].text)
  })

  it('does not say the family twice under a title that says it', () => {
    render(<PlaceText stop={stopAt('genre', genre.slug)} brief />)
    expect(text()).not.toContain(`${family}, ${genre.period}`)
    expect(text()).toContain('Birthplace:')
  })
})
