import { describe, expect, it } from 'vitest'
import { countryName } from '../time/countries'
import { narrow } from '../time/narrow'

// [country, format, pressings, pressings with a video]
const facets = { available: 2, counts: [
  ['US', 'vinyl', 40, 12], ['UK', 'vinyl', 30, 9], ['UK', 'cd', 12, 1], ['France', 'vinyl', 6, 6], ['France', 'cd', 5, 5], ['Peru', 'cd', 9, 9], ['', 'other', 3, 0],
] }
const none = { country: '', format: '', sound: false }

describe('the filters of a year', () => {
  it('leave out what has fewer than ten records, the largest first', () => {
    const left = narrow(facets, none)
    expect(left.countries).toEqual([['UK', 42], ['US', 40], ['France', 11]])
    expect(left.formats).toEqual([['vinyl', 76], ['cd', 26]])
    expect(left.total).toBe(105)
  })

  it('count what the other choices leave', () => {
    const left = narrow(facets, { ...none, country: 'UK' })
    expect(left.formats).toEqual([['vinyl', 30], ['cd', 12]])
    expect(left.countries).toHaveLength(3)
    expect(left.total).toBe(42)
    expect(narrow(facets, { ...none, sound: true }).countries).toEqual([['US', 12], ['France', 11], ['UK', 10]])
  })

  it('put aside a choice that this year does not have, and keep it while the year loads', () => {
    expect(narrow(facets, { ...none, country: 'Peru' })).toMatchObject({ country: '', total: 105 })
    expect(narrow(facets, { ...none, country: 'US', format: 'cd' })).toMatchObject({ country: 'US', format: '', total: 40 })
    expect(narrow(undefined, { ...none, country: 'Peru' })).toMatchObject({ country: 'Peru', countries: [], total: null })
  })

  it('offer nothing with a catalogue that does not know them', () => {
    expect(narrow({ counts: [], available: 0 }, { ...none, country: 'US' })).toMatchObject({ country: '', countries: [], formats: [] })
  })
})

it('the countries of Discogs are named in French, what is no country stays', () => {
  expect(['US', 'UK', 'Germany', 'UK & Europe', 'Europe'].map((name) => countryName(name, 'fr')))
    .toEqual(['États-Unis', 'Royaume-Uni', 'Allemagne', 'UK & Europe', 'Europe'])
  expect(countryName('Germany', 'en')).toBe('Germany')
})
