// The texts of the data: each has its French, and the page shows it.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { city, inLanguage } from '../lib/mapData'
import useStore from '../stores/useStore'
import { findPlaces } from '../utils/vibeSearch'

const read = (name) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'))
const TEXTS = ['text', 'why', 'reason', 'note', 'period', 'birthplace', 'country']

function textsOf(value, named, found = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => textsOf(item, named, found))
  else if (value && typeof value === 'object') {
    for (const [key, held] of Object.entries(value)) {
      if (held && typeof held === 'string' && (TEXTS.includes(key) || (named && key === 'title'))) found.add(held)
      else textsOf(held, key === 'walks', found)
    }
  }
  return found
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(read(url.match(/data\/(.+)\.json/)[1]))))))
afterEach(() => vi.unstubAllGlobals())

describe('the French of the data', () => {
  it.each(['map', 'genres', 'cities'])('%s.json: every text has its French, and nothing else is kept', (name) => {
    const french = read(`fr-${name}`)
    const texts = textsOf(read(name))
    expect([...texts].filter((text) => !french[text]?.trim())).toEqual([])
    const names = name === 'cities' ? read(name).cities.map((c) => c.name) : []
    expect(Object.keys(french).filter((text) => !texts.has(text) && !names.includes(text))).toEqual([])
  })

  it('shows the texts in French, and leaves the names of the records', async () => {
    const genres = await inLanguage('genres', read('genres'), 'fr')
    const own = read('genres').genres.house
    expect(genres.genres.house.text).toBe(read('fr-genres')[own.text])
    expect(genres.genres.house.records[0]).toMatchObject({ artist: own.records[0].artist, title: own.records[0].title })
    expect(await inLanguage('genres', own, 'en')).toBe(own)
  })

  it('finds a city by both its names', async () => {
    const cities = await inLanguage('cities', read('cities'), 'fr')
    useStore.setState({ cities })
    expect(city('london').name).toBe('Londres')
    expect(city('New York').name).toBe('New York')
    for (const asked of ['londres', 'london']) {
      expect(findPlaces(asked, { cities: cities.cities })[0]).toMatchObject({ id: 'london', name: 'Londres' })
    }
  })
})
