// Owner: lot 4 (views3d). Family names over their hills, more room for the names of the
// hills, and the cities that are named first.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { layoutNames } from '../components/Names'
import { css, regionColour, rgb } from '../lib/hillColour'
import { citySpots, cityWeights } from '../lib/mapMath'
import { hillSpots, regionSpots, twoLines } from '../lib/regions'
import { HALO } from '../tokens/labels'

const data = (name) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf-8'))
const measure = (text) => text.length * 8
const screen = { width: 390, height: 600, measure }
const item = (id, x, y, more = {}) => ({ id, kind: 'genre', name: id, count: '', strong: false, x, y, priority: 0, ...more })
const textsOf = (items) => layoutNames(items, screen).names.map((n) => n.text)

describe('a name with no room at its first spot', () => {
  const great = item('great', 100, 100, { priority: 2 })

  it('takes another spot, once the others have had their first', () => {
    const small = item('small', 100, 100, { later: [[100, 130]], priority: 1 })
    const next = item('next', 100, 130)
    expect(textsOf([great, small])).toEqual(['great', 'small'])
    expect(textsOf([great, small, next])).toEqual(['great', 'next'])
  })

  it('takes a smaller size when that is what fits', () => {
    const measure = (text, font) => text.length * (font.includes('13px') ? 6 : 10)
    const wall = [{ x: 0, y: 0, w: 75, h: 600 }, { x: 125, y: 0, w: 265, h: 600 }]
    const { names } = layoutNames([item('house', 100, 100, { small: 13 })], { ...screen, measure, blocked: wall })
    expect(names.map((n) => n.size)).toEqual([13])
  })

  it('never covers what it must not', () => {
    const hill = [{ x: 80, y: 90, w: 40, h: 20 }]
    expect(textsOf([item('over', 100, 100, { avoid: hill })])).toEqual([])
    expect(textsOf([item('beside', 100, 100, { avoid: hill, later: [[125, 100, 1]] })])).toEqual(['beside'])
  })
})

describe('family names', () => {
  it('breaks a long one over two lines, in one box', () => {
    expect(twoLines('Jazz, Soul & Hip Hop')).toEqual(['Jazz, Soul &', 'Hip Hop'])
    expect(twoLines('House')).toEqual(['House'])
    const region = item('jazzsoul', 100, 100, { kind: 'family', lines: ['JAZZ, SOUL &', 'HIP HOP'], spacing: 1, size: 17 })
    const { names, boxes } = layoutNames([region], screen)
    expect(names.map((n) => n.text)).toEqual(['JAZZ, SOUL &', 'HIP HOP'])
    expect(boxes).toHaveLength(1)
    expect(names[1].y - names[0].y).toBe(20)
  })

  it('stands among its own hills, not among those of another family', () => {
    const hills = [
      { family: 'a', x: 100, y: 100, r: 20 }, { family: 'a', x: 160, y: 100, r: 20 },
      { family: 'b', x: 300, y: 100, r: 20 },
    ]
    const spots = regionSpots('a', hills)
    expect(spots.length).toBeGreaterThan(5)
    for (const [x, y] of spots) {
      expect(Math.hypot(300 - x, y - 100)).toBeGreaterThan(Math.min(Math.hypot(100 - x, y - 100), Math.hypot(160 - x, y - 100)) - 15)
    }
    expect(regionSpots('nobody', hills)).toEqual([])
  })

  it('keeps the name of a hill nearer to its own hill than to a neighbour', () => {
    const own = { x: 100, y: 100, r: 20 }
    const spots = hillSpots(own, [own, { x: 100, y: 140, r: 20 }])
    expect(spots.length).toBeGreaterThan(0)
    expect(spots.every(([, y]) => y <= 122)).toBe(true)
  })

  it('is dark enough to read on its halo and on the land', () => {
    const light = (c) => {
      const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
    const halo = HALO.match(/\d+/g).slice(0, 3).map((v) => v / 255)
    for (const { hue, name } of data('map').families) {
      expect(css(regionColour(hue))).toMatch(/^rgba/)
      // Each letter has a halo; the land is what shows around it.
      for (const ground of [halo, rgb('#E5EBE8')]) {
        expect(contrast(regionColour(hue), ground), name).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('the cities', () => {
  it('names London first, and the cities that everybody looks for before their neighbours', () => {
    const { cities, routes } = data('cities')
    const weights = cityWeights(cities, routes)
    for (const id of ['bristol', 'amsterdam', 'brussels', 'paris', 'manchester', 'sheffield', 'brighton']) {
      expect(weights.get('london'), id).toBeGreaterThan(weights.get(id))
    }
    for (const id of ['amsterdam', 'berlin', 'paris']) {
      for (const other of ['brussels', 'dusseldorf', 'cologne', 'rotterdam', 'frankfurt', 'sheffield']) {
        expect(weights.get(id), `${id} before ${other}`).toBeGreaterThan(weights.get(other))
      }
    }
  })

  it('names Amsterdam between London and Berlin on a computer', () => {
    // where the dots stand at the opening zoom, 1440x900
    const dots = { london: [728, 340], berlin: [886, 325], paris: [752, 392], amsterdam: [788, 328], rotterdam: [782, 336] }
    const items = Object.entries(dots).map(([id, [x, y]], i) => (
      { id, kind: 'city', name: id, x, y, spots: citySpots({ x, y }), priority: 10 - i,
        soft: Object.values(dots).map(([a, b]) => ({ x: a - 5, y: b - 5, w: 10, h: 10 })) }))
    const { names } = layoutNames(items, { width: 1440, height: 900, measure: (text) => text.length * 8.6 })
    expect(names.map((n) => n.text)).toEqual(expect.arrayContaining(['london', 'berlin', 'paris', 'amsterdam']))
  })
})
