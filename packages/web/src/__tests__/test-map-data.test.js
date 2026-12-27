import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askFirst } from '../first'
import { dataUrl } from '../lib/build'
import { city, fetchData, nearest, nextPlaces, place, start } from '../lib/mapData'
import useStore from '../stores/useStore'
import * as data from './fixtures'

beforeEach(() => useStore.setState({ map: data.map, details: data.details, cities: data.cities, walk: null, trail: [] }))

const meadow = { kind: 'genre', id: 'meadow' }

describe('map.json, asked for before the app', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is not asked again, unless it did not come', async () => {
    const answers = [new Response('', { status: 503 }), new Response(JSON.stringify(data.map))]
    const mine = ([url]) => url === dataUrl('map')
    vi.stubGlobal('fetch', vi.fn(async (url) => (mine([url]) ? answers.shift() : new Response('{}'))))
    askFirst({ search: '' }, null)
    await expect(fetchData('map')).rejects.toThrow('503')
    expect(fetch.mock.calls.filter(mine)).toHaveLength(1)
    await expect(fetchData('map')).resolves.toEqual(data.map)
    expect(fetch.mock.calls.filter(mine)).toHaveLength(2)
  })
})

describe('places', () => {
  it('joins map.json and genres.json', () => {
    expect(place('meadow')).toMatchObject({ name: 'Meadow', family: expect.any(String), text: expect.any(String) })
    expect(place('nothing')).toBeNull()
    useStore.setState({ details: null })
    expect(place('meadow').text).toBeUndefined()
  })

  it('finds a city by id or old name', () => {
    expect(city('portamber').name).toBe('Port Amber')
    expect(city('port amber').id).toBe('portamber')
    expect(city('nowhere')).toBeNull()
  })
})

describe('start', () => {
  const { stops, walk } = data.map.start

  it('is the first stop of the first walk with a record', () => {
    expect(start({ [stops[2]]: 3 })).toEqual({ slug: stops[2], walk: { id: walk, i: 2 } })
  })

  it('is its first stop before the counts arrive', () => expect(start({})).toEqual({ slug: stops[0], walk: { id: walk, i: 0 } }))

  it('is the first genre with a record when the map names no walk', () => {
    useStore.setState({ map: { ...data.map, start: undefined } })
    expect(start({ frost: 1 })).toEqual({ slug: 'frost', walk: null })
  })
})

describe('where next', () => {
  const next = data.details.genres.meadow.next

  it('gives the reasons of genres.json', () => {
    const rows = nextPlaces(meadow)
    expect(rows.map((r) => r.id)).toEqual(next.map((n) => n.to))
    for (const [i, { kind, reason }] of next.entries()) {
      if (kind === 'after') expect(rows[i].reason).toBe(reason)
      if (kind === 'before') expect(rows[i].reason).toBe(`Led to Meadow: ${reason}`)
      if (kind === 'near') expect(rows[i].reason).toBe('Nearby on the map')
    }
  })

  it('puts places with records first', () => {
    const last = next[next.length - 1].to
    expect(nextPlaces(meadow, { [last]: 2 })[0].id).toBe(last)
  })

  it('walks through every place with records before it comes back to one', () => {
    const counts = Object.fromEntries(data.map.genres.map((g) => [g.slug, 1]))
    const been = ['meadow']
    while (been.length < data.map.genres.length) {
      useStore.setState({ trail: been.map((id) => ({ kind: 'genre', id })) })
      been.push(nextPlaces({ kind: 'genre', id: been.at(-1) }, counts)[0].id)
    }
    expect(new Set(been).size).toBe(data.map.genres.length)
    // All of them seen: the one left the longest ago among those that this place leads to.
    useStore.setState({ trail: been.map((id) => ({ kind: 'genre', id })) })
    const onward = nextPlaces({ kind: 'genre', id: been.at(-1) }, counts)
    expect(been.indexOf(onward[0].id)).toBe(Math.min(...onward.map((p) => been.indexOf(p.id))))
  })

  it('leads a walk to its next stop', () => {
    const [walk] = data.details.walks
    useStore.setState({ walk: { id: walk.id, i: 0 } })
    expect(nextPlaces(meadow)[0]).toEqual({
      kind: 'genre', id: walk.stops[1].genre, reason: `Stop 2 of ${walk.stops.length}, ${walk.title}`, walk: { id: walk.id, i: 1 },
    })
    // The walk goes on even where nothing is in stock, before the places that have some.
    const other = nextPlaces(meadow).at(-1).id
    expect(nextPlaces(meadow, { [other]: 3 }).map((r) => r.id).slice(0, 2)).toEqual([walk.stops[1].genre, other])
  })

  it('shows the note of a walk step between two places without a link', () => {
    const [walk] = data.details.walks
    const [here, after] = walk.stops
    const linked = ({ from, to }) => [here.genre, after.genre].includes(from) && [here.genre, after.genre].includes(to)
    useStore.setState({ walk: { id: walk.id, i: 0 }, map: { ...data.map, links: data.map.links.filter((l) => !linked(l)) } })
    expect(nextPlaces({ kind: 'genre', id: here.genre })[0]).toEqual({
      kind: 'genre', id: after.genre, reason: `Stop 2 of ${walk.stops.length}, ${walk.title}: ${after.note}`, walk: { id: walk.id, i: 1 },
    })
    useStore.setState({ map: { ...data.map, links: [{ from: after.genre, to: here.genre, year: 2000 }] } })
    expect(nextPlaces({ kind: 'genre', id: here.genre })[0].reason).toBe(`Stop 2 of ${walk.stops.length}, ${walk.title}`)
  })

  it('reads the links of map.json while genres.json is missing', () => {
    useStore.setState({ details: null })
    for (const row of nextPlaces(meadow)) expect(row.reason).toMatch(/^(Grew out of|Led to) Meadow, \d{4}$/)
  })

  it('leads from a city along its routes, the latest first, then to its genres', () => {
    const here = data.cities.cities[0]
    const rows = nextPlaces({ kind: 'city', id: here.id })
    expect(rows.filter((r) => r.kind === 'genre').map((r) => r.id)).toEqual(here.genres)
    expect(rows.at(-1).reason).toBe(`A sound of ${here.name}`)
  })

  it('offers the closest places that have records', () => {
    expect(nearest(meadow, 3, {})).toEqual([])
    const rows = nearest(meadow, 2, { openmeadow: 1, frost: 1, velvet: 1 })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ kind: 'genre', id: 'openmeadow', reason: 'Nearby on the map' })
  })
})
