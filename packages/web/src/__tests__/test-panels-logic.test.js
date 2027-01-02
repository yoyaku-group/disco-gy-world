import { afterEach, describe, expect, it, vi } from 'vitest'
import { deserializePath, serializePath } from '../lib/pathSerializer'
import { codeOf, needsCities, resolveWalk, startIndex, stockOf } from '../panels/walks'
import { addressFor, website } from '../panels/links'
import { releasesOf } from '../panels/names'
import * as data from './fixtures'

const known = { details: data.details, map: data.map, cities: data.cities }
const walk = data.details.walks[0]
const plain = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
const pathOf = (...slugs) => ({ title: '', description: '', waypoints: slugs.map((slug) => ({ slug, note: '' })) })

describe('the code of a walk', () => {
  // These words give "+", "/" and "=" in plain base64.
  const path = { title: '', description: '>>>???', waypoints: [{ slug: 'rise&drift', note: 'é~' }] }

  it('needs no escaping in an address', () => {
    expect(serializePath(path)).toMatch(/^[\w-]+$/)
  })

  it('is read back as written, escaped or in plain base64', () => {
    const old = plain('|>>>???|rise&drift:é~')
    expect(old).toMatch(/[+/=]/)
    for (const code of [serializePath(path), old, encodeURIComponent(old)]) {
      expect(deserializePath(code).waypoints).toEqual(path.waypoints)
    }
  })

  it('is refused when it is very long', () => {
    expect(deserializePath(plain(`||${'meadow,'.repeat(800)}`))).toBeNull()
  })

  it('keeps forty stops at most', () => {
    expect(deserializePath(plain(`||${'meadow,'.repeat(60)}`)).waypoints).toHaveLength(40)
  })
})

describe('a walk asked for', () => {
  it('waits for the data, and knows ours by its id', () => {
    expect(resolveWalk({ id: walk.id }, { map: data.map })).toBeUndefined()
    const found = resolveWalk({ id: walk.id }, known)
    expect(found).toMatchObject({ id: walk.id, title: walk.title, curated: true })
    expect(found.stops.map((s) => s.id)).toEqual(walk.stops.map((s) => s.genre))
    expect(resolveWalk({ id: 'walk-99' }, known)).toBeNull()
  })

  it('keeps only places of the map from a shared address, and none of its words', () => {
    const code = serializePath({
      title: 'Call this number',
      description: 'Pay here',
      waypoints: [{ slug: 'meadow', note: 'Send money' }, { slug: 'nowhere', note: '' }, { slug: '@portamber', note: '' }],
    })
    const found = resolveWalk({ id: 'path', q: code }, known)
    expect(found.stops).toEqual([
      { kind: 'genre', id: 'meadow', note: '' },
      { kind: 'city', id: 'portamber', note: '' },
    ])
    expect(JSON.stringify({ ...found, code: null, id: null })).not.toMatch(/number|Pay|money/)
    expect(needsCities({ id: 'path', q: code }, [])).toBe(true)
    expect(resolveWalk({ id: 'path', q: code }, { ...known, cities: null })).toBeUndefined()
    expect(resolveWalk({ id: `path:${code}` }, known).stops).toHaveLength(2)
  })

  it('follows the old name of a genre', () => {
    const [before, after] = Object.entries(data.map.moved)[0]
    const found = resolveWalk({ id: 'path', q: serializePath(pathOf(before)) }, known)
    expect(found.stops[0].id).toBe(after)
  })

  it('says when an address holds no walk', () => {
    expect(resolveWalk({ id: 'path', q: 'nonsense!' }, known)).toBeNull()
    expect(resolveWalk({ id: 'path', q: serializePath(pathOf('nowhere')) }, known)).toBeNull()
    expect(resolveWalk({ id: 'path' }, known)).toBeNull()
  })

  it('makes the same walk again from its code', () => {
    const curated = resolveWalk({ id: walk.id }, known)
    expect(resolveWalk({ id: 'path', q: codeOf(curated) }, known)).toEqual(curated)
    const trail = [{ kind: 'genre', id: 'meadow' }, { kind: 'city', id: 'orrin' }, { kind: 'genre', id: 'meadow' }]
    const mine = resolveWalk({ id: 'mine' }, { ...known, trail })
    expect(mine.stops).toHaveLength(2)
    expect(resolveWalk({ id: 'path', q: codeOf(mine) }, known).stops).toEqual(mine.stops)
  })

  it('starts at its first stop with a record', () => {
    const found = resolveWalk({ id: walk.id }, known)
    expect(startIndex(found, { [walk.stops[2].genre]: 1 }, data.cities)).toBe(2)
    expect(startIndex(found, {}, data.cities)).toBe(0)
    expect(startIndex(found, null, data.cities)).toBe(0)
  })

  it('counts the records of a city through its sounds', () => {
    expect(stockOf({ kind: 'city', id: 'portamber' }, { harbour: 2, saltdisco: 1, meadow: 9 }, data.cities)).toBe(3)
    expect(stockOf({ kind: 'genre', id: 'meadow' }, {}, data.cities)).toBe(0)
  })
})

describe('addresses given out', () => {
  const origin = 'https://example.test'
  const at = (target, more) => addressFor(target, { origin, ...more })

  it('uses the plain page of a genre and of a record', () => {
    expect(at({ kind: 'genre', id: 'rise&drift' })).toBe(`${origin}/genre/rise%26drift`)
    expect(at({ kind: 'genre', id: 'house' }, { lang: 'fr' })).toBe(`${origin}/fr/genre/house`) // the friend gets the same language
    expect(at({ kind: 'record', id: 'AB1' }, { lang: 'fr' })).toBe(`${origin}/record/AB1`) // one page for both
    expect(at({ kind: 'record', id: '9/Z' })).toBe(`${origin}/record/9%2FZ`)
    expect(at({ kind: 'city', id: 'portamber' })).toBe(`${origin}/?city=portamber`)
  })

  it('gives the record in front for an artist, a label or a list', () => {
    expect(at({ kind: 'artist', id: 'Nora Plume' }, { sku: 'ZZT001' })).toBe(`${origin}/record/ZZT001`)
    expect(at({ kind: 'label', id: 'Quiet Harbour' })).toBeNull()
  })

  it('gives a walk with stops as /#path=', () => {
    const found = resolveWalk({ id: walk.id }, known)
    expect(at({ kind: 'walk', id: walk.id }, { walk: found })).toBe(`${origin}/#path=${codeOf(found)}`)
    expect(at({ kind: 'walk', id: 'mine' }, { walk: { stops: [] } })).toBeNull()
  })
})

describe('the website of a record shop', () => {
  it.each([
    ['https://shop.example', 'https://shop.example/'],
    ['shop.example/page', 'https://shop.example/page'],
    ['http://a.example; http://b.example', 'http://a.example/'],
  ])('is a web address: %s', (value, url) => expect(website(value)).toBe(url))

  it.each([null, '', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.example', 'yes'])(
    'is left out otherwise: %s',
    (value) => expect(website(value)).toBeNull(),
  )
})

describe('the releases of a name', () => {
  afterEach(() => vi.unstubAllGlobals())
  const row = (artist, more) => ({ artist, title: 'A', label: 'L', year: 0, discogs_id: 7, youtube_url: null, ...more })

  it('keeps the exact name, and turns rows into tracks', async () => {
    const releases = [
      row('Nora Plume', { youtube_url: 'https://www.youtube.com/watch?v=abcdefghijk' }),
      row('NORA PLUME ', { youtube_url: 'https://youtu.be/ABCDEFGHIJK?t=3' }),
      row('Nora Plume Trio'),
    ]
    const fetch = vi.fn(async () => new Response(JSON.stringify({ releases })))
    vi.stubGlobal('fetch', fetch)
    const tracks = await releasesOf('artist', 'Nora Plume')
    expect(tracks.map((t) => t.video)).toEqual(['abcdefghijk', 'ABCDEFGHIJK'])
    expect(tracks[0]).toEqual({
      artist: 'Nora Plume', title: 'A', label: 'L', year: null, discogsId: 7, video: 'abcdefghijk', why: null,
    })
    expect(fetch.mock.calls[0][0]).toBe('/api/artists/Nora%20Plume/releases?limit=200')
  })

  it('has nothing when it cannot be read or was not asked properly', async () => {
    const fetch = vi.fn(async () => new Response('no', { status: 500 }))
    vi.stubGlobal('fetch', fetch)
    expect(await releasesOf('label', 'Quiet Harbour')).toEqual([])
    fetch.mockRejectedValueOnce(new TypeError('Load failed'))
    expect(await releasesOf('label', 'Quiet Harbour')).toEqual([])
    expect(await releasesOf('genre', 'meadow')).toEqual([])
    expect(await releasesOf('artist', ' ')).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(3) // the dropped question was asked once more
  })
})
