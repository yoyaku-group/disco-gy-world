// Owner: lot 4 (views3d). The land of the Earth as triangles.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { feature, mesh } from 'topojson-client'
import { STEP, band, cut, segments, toSphere, triangles, unwrap } from '../lib/earthMesh'

const sides = (corners) => {
  const out = []
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = corners.slice(i, i + 3)
    out.push([a, b], [b, c], [c, a])
  }
  return out
}
const length = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1])
const area = (corners) => {
  let sum = 0
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = corners.slice(i, i + 3)
    sum += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
  }
  return sum
}

describe('earthMesh', () => {
  it('cuts a triangle into short sides without losing or adding surface', () => {
    for (const triangle of [[[0, 0], [30, 0], [0, 20]], [[0, 0], [40, 1], [20, 3]], [[0, 0], [4, 0], [2, 40]]]) {
      const parts = cut(triangle, [])
      expect(sides(parts).every((side) => length(side) <= STEP)).toBe(true)
      expect(area(parts)).toBeCloseTo(area(triangle), 6)
    }
  })

  it('follows a coast across the edge of the map instead of jumping to the other side', () => {
    const ring = [[170, 60], [-170, 60], [-170, 70], [170, 70], [170, 60]]
    expect(unwrap(ring).map((p) => p[0])).toEqual([170, 190, 190, 170, 170])
    const corners = triangles([[ring]])
    expect(area(corners)).toBeCloseTo(200, 6)
  })

  it('closes the land around the South Pole', () => {
    const around = [[-180, -70], [-60, -70], [60, -70], [180, -70], [-180, -70]].map(([x, y]) => [x === 180 ? 179 : x, y])
    const closed = unwrap(around)
    expect(closed.some((p) => p[1] === -90)).toBe(true)
  })

  it('leaves out a border step that crosses the edge of the map', () => {
    expect(segments([[[179, 0], [-179, 0]]])).toEqual([])
    const pairs = segments([[[0, 0], [12, 0]]])
    expect(pairs.length % 2).toBe(0)
    expect(band(pairs, 0.4).length).toBe((pairs.length / 2) * 6)
  })

  it('has no side that runs across the world with the real borders', () => {
    const topology = JSON.parse(readFileSync('public/geo/countries-110m.json', 'utf-8'))
    const land = feature(topology, topology.objects.land)
    const polygons = land.features.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
    const corners = triangles(polygons)
    expect(corners.length).toBeGreaterThan(3000)
    expect(sides(corners).every((side) => length(side) <= STEP)).toBe(true)
    expect(toSphere(corners, 100).every(Number.isFinite)).toBe(true)
    expect(mesh(topology, topology.objects.countries).coordinates.length).toBeGreaterThan(0)
  })
})
