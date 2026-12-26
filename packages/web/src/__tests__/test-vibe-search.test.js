// What typed words find among places, names and the tracks of our selection
//. The family search of the former tests is
// gone with it: a family name is not a place.
import { describe, expect, it } from 'vitest'
import { findNames, findPlaces, findTracks, norm, scoreName, spelled } from '../utils/vibeSearch'

const genre = (name, releases = 1) => ({ slug: norm(name).replace(/ /g, '-'), name, releases })
const genres = [
  genre('House', 900), genre('Deep House', 400), genre('Tech House', 300), genre('Detroit Techno', 200),
  genre('Techno', 800), genre('2-Step', 40), genre('Drum & Bass', 500), genre('Atmospheric Drum & Bass', 30),
  genre('Ambient', 100), genre('R&B', 20),
]
const also = { 'drum-and-bass': ['dnb', "drum'n'bass"], 'detroit-techno': ['motor city'] }
const details = {
  genres: {
    'deep-house': {
      also: [],
      records: [
        { artist: 'Moodymann', title: 'Mahogany Brown', label: 'Peacefrog', video: 'abc' },
        { artist: 'Isolée', title: 'Beau Mot Plage', label: 'Playhouse', video: null },
        { artist: 'Larry Heard', title: 'Missing You', label: 'Alleviated' },
      ],
    },
    ...Object.fromEntries(Object.entries(also).map(([slug, names]) => [slug, { also: names, records: [] }])),
  },
}
const cities = [{ id: 'detroit', name: 'Detroit' }, { id: 'berlin', name: 'Berlin' }]
const data = { genres, details, cities, counts: {} }
const first = (query, typo) => findPlaces(query, data, typo)[0]?.name

describe('places', () => {
  it.each([
    ['deep house', 'Deep House'],
    ['deephouse', 'Deep House'],
    ['Deep-House', 'Deep House'],
    ['deep house vinyl', 'Deep House'],
    ['house', 'House'],
    ['2 step', '2-Step'],
    ['2step', '2-Step'],
    ['dnb', 'Drum & Bass'],
    ['drum and bass', 'Drum & Bass'],
    ['drumnbass', 'Drum & Bass'],
    ['r&b', 'R&B'],
    ['motor city', 'Detroit Techno'],
    ['berlin', 'Berlin'],
  ])('"%s" leads to %s first', (query, name) => expect(first(query)).toBe(name))

  it('lists a name that holds the words before a name that was only part of them', () => {
    expect(findPlaces('deep house', data).map((p) => p.name)).toEqual(['Deep House', 'House'])
  })

  it('tries a typo only when asked, one letter from four, two from seven', () => {
    expect(findPlaces('detriot', data)).toEqual([])
    expect(findPlaces('detriot', data, true).map((p) => p.name)).toEqual(['Detroit Techno', 'Detroit'])
    expect(first('techmo', true)).toBe('Techno')
    expect(first('hosue', true)).toBe('House') // two letters swapped
    expect(findPlaces('hose', data, true).length).toBeGreaterThan(0)
    expect(findPlaces('hoes', data, true)).toEqual([])
  })

  it('puts the fuller place first among equals', () => {
    const counts = { techno: 1, 'tech-house': 9 }
    expect(findPlaces('tec', { ...data, counts }).map((p) => p.name).slice(0, 2)).toEqual(['Tech House', 'Techno'])
  })

  it('finds nothing for no words and for unknown ones', () => {
    expect(findPlaces('', data)).toEqual([])
    expect(findPlaces('  - ', data)).toEqual([])
    expect(findPlaces('zzzz', data)).toEqual([])
  })
})

describe('tracks of our selection', () => {
  it('needs every word in one of the fields, accents aside', () => {
    expect(findTracks('moodymann mahogany', details).map((t) => t.track.title)).toEqual(['Mahogany Brown'])
    expect(findTracks('isolee beau', details).map((t) => [t.slug, t.track.artist])).toEqual([['deep-house', 'Isolée']])
    expect(findTracks('moodymann plage', details)).toEqual([])
  })

  it('forgives a typo when asked', () => {
    expect(findTracks('moodyman mahogani', details, true)).toHaveLength(1)
  })

  it('is empty before genres.json', () => expect(findTracks('isolee', null)).toEqual([]))
})

describe('artists and labels', () => {
  it('leaves "Various Artists" out and keeps one of each', () => {
    expect(findNames('various', ['Various Artists', 'Various Artists'])).toEqual([])
    expect(findNames('moon harbour', ['Moon Harbour', 'Harbour', 'Moon Harbour'])).toEqual(['Moon Harbour', 'Harbour'])
  })

  it('answers when every word of the name was typed', () => {
    expect(findNames('25 years moon harbour', ['Moon Harbour'])).toEqual(['Moon Harbour'])
    expect(scoreName(['boards', 'of', 'canada', 'inferno'], 'Boards Of Canada')).toBeGreaterThan(0)
    expect(scoreName(['moon'], 'Moon Harbour')).toBeGreaterThan(0)
    expect(scoreName(['boards', 'inferno'], 'Boards Of Canada')).toBe(0)
  })
})

describe('a record of the shop', () => {
  const record = { title: "L'Été Sound Stream", artists: ['Nora Plume'], labels: ['Quiet Harbour'], sku: 'FS-007' }

  it.each(['nora', 'plume quiet', 'soundstream', 'sound-stream', 'ete', 'fs007', 'fs 007', 'quiet h'])(
    'holds "%s" as typed', (query) => expect(spelled(query, record)).toBe(true),
  )

  it.each(['norra', 'quiet harbor', 'soudstream'])('does not hold "%s"', (query) => expect(spelled(query, record)).toBe(false))
})
