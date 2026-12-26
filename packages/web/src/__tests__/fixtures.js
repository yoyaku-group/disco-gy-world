// The example of the map builder: what the app reads in development and in tests.
import { readFileSync } from 'node:fs'

const read = (name) => JSON.parse(readFileSync(`../pipeline/tests/fixtures/world_map/expected/${name}.json`, 'utf-8'))

export const map = read('map')
export const details = read('genres')
export const cities = read('cities')

export const record = (n, more = {}) => ({
  id: 1000 + n, sku: `ZZT00${n}`, title: `Record ${n}`, artists: ['Nora Plume'], labels: ['Quiet Harbour'],
  state: 'buy', has_audio: true, genres: ['meadow'], price: { amount_minor: 1000, currency: 'EUR' },
  image: { thumb: null, large: null }, ...more,
})
