// Where things stand on the screen, and what a tap there means.
import { describe, expect, it } from 'vitest'
import {
  FOCAL, TAP, arc, boundsOf, clearPoint, coastline, familyMode, farthest, focusPoint, globeAt, hitTest, landAt, landLimit,
  middleOf, mix, panGlobe, panMap, planetPlaces, projectGlobe, projectMap, wrapLng,
} from '../lib/mapMath'
import * as data from './fixtures'

const { genres } = data.map
const screen = { width: 390, height: 844 }

describe('the flat map of hills', () => {
  const cam = { x: 3, z: -2, d: 76, p: 50 }
  const focus = { x: 195, y: 300 }

  it('looks at the point the camera names', () => {
    expect(projectMap(cam, focus, 3, 0, -2)).toMatchObject({ x: 195, y: expect.closeTo(300, 6), depth: expect.closeTo(76, 6) })
  })

  it('moves with the finger', () => {
    const moved = projectMap(panMap(cam, 60, 40), focus, 3, 0, -2)
    // Within a few pixels: at a tilt, the point also comes a little closer to the camera.
    expect(Math.abs(moved.x - 255)).toBeLessThan(4)
    expect(Math.abs(moved.y - 340)).toBeLessThan(4)
  })

  it('shows family names once two hills are closer than a thumb', () => {
    expect(familyMode((FOCAL * 6) / TAP - 1)).toBe(false)
    expect(familyMode((FOCAL * 6) / TAP + 1)).toBe(true)
    // Zooming out goes far enough for the families, on a phone too.
    expect(familyMode(farthest(boundsOf(genres), screen.width, screen.height))).toBe(true)
  })

  it('has every hill inside the coast', () => {
    const coast = coastline(genres, 6)
    const xs = coast.map((p) => p[0])
    const zs = coast.map((p) => p[1])
    const { left, right, top, bottom } = boundsOf(genres)
    expect(Math.min(...xs)).toBeLessThan(left)
    expect(Math.max(...xs)).toBeGreaterThan(right)
    expect(Math.min(...zs)).toBeLessThan(top)
    expect(Math.max(...zs)).toBeGreaterThan(bottom)
  })
})

describe('the globes', () => {
  const state = { lat: 46, lng: 9, r: 585 }
  const focus = { x: 195, y: 380 }

  it('puts a point of the screen back where it came from', () => {
    for (const [lat, lng] of [[46, 9], [52.5, 13.4], [35, -5]]) {
      const point = projectGlobe(state, focus, screen.height, lat, lng)
      expect(point.front).toBe(true)
      const at = globeAt(state, focus, screen.height, point.x, point.y)
      expect(at.lat).toBeCloseTo(lat, 6)
      expect(at.lng).toBeCloseTo(lng, 6)
    }
  })

  it('does not show the far side, and says nothing beside the globe', () => {
    expect(projectGlobe(state, focus, screen.height, -46, -171).front).toBe(false)
    expect(globeAt({ lat: 0, lng: 0, r: 100 }, focus, screen.height, 0, 0)).toBeNull()
  })

  it('turns the short way, and never over a pole', () => {
    expect(wrapLng(190)).toBe(-170)
    expect(mix({ lat: 0, lng: 170, r: 100 }, { lat: 0, lng: -170, r: 100 }, 0.5).lng).toBeCloseTo(180, 6)
    expect(panGlobe({ lat: 79, lng: 0, r: 100 }, 0, 500).lat).toBe(80)
  })

  it('draws a route from one city to the other', () => {
    const [a, b] = data.cities.cities
    const points = arc(a, b)
    expect(points[0].lat).toBeCloseTo(a.lat, 6)
    expect(points.at(-1).lng).toBeCloseTo(b.lng, 6)
    expect(Math.max(...points.map((p) => p.lift))).toBeGreaterThan(1.05)
  })

  it('gives every genre its own land', () => {
    const places = planetPlaces(genres)
    const limit = landLimit(genres.length)
    for (const [slug, place] of places) {
      expect(Math.abs(place.lat)).toBeLessThanOrEqual(68)
      expect(landAt(places, place, limit)).toBe(slug)
    }
    expect(landAt(places, { lat: 89, lng: 0 }, 1)).toBeNull()
  })
})

describe('the middle of what the panels leave free', () => {
  const at = (layout, layer, more = {}) => focusPoint({ ...screen, layout, layer, free: { top: 56, bottom: 430 }, ...more })

  it('stands between the top bar and the home panel on a phone', () => {
    expect(at('portrait', 'map')).toEqual({ x: 195, y: expect.closeTo(56 + (844 - 56 - 430) * 0.52, 6) })
  })

  it('stands right of the name of an open place', () => {
    const point = at('portrait', 'stop')
    expect(point.x).toBeGreaterThan(195)
    expect(point.y).toBeLessThan(160)
  })

  it('stands beside the panels on a wide screen', () => {
    expect(at('computer', 'map', { width: 1440, height: 900 })).toEqual({ x: 1440 * 0.58, y: 450 })
    expect(at('computer', 'stop', { width: 1440, height: 900 })).toEqual({ x: 452, y: 450 })
    expect(at('sideways', 'map', { width: 844, height: 390 }).x).toBeGreaterThan(422)
  })

  it('stands above a panel that large text makes four fifths of a phone high', () => {
    const point = focusPoint({ width: 390, height: 664, layout: 'portrait', layer: 'map', free: { top: 56, bottom: 498 } })
    expect(point.y).toBeLessThan(166)
  })

  it('ignores a side that would leave nothing', () => {
    expect(at('portrait', 'map', { free: { top: 844, bottom: 844 } }).y).toBeGreaterThan(300)
  })
})

describe('the start hill, with the buttons of the map over it', () => {
  const size = { width: 390, height: 664 }
  const box = (left, top, right, bottom) => ({ x: left, y: top, w: right - left, h: bottom - top })
  const hill = ({ x, y }, up, down) => box(x - 40, y - up, x + 40, y + down)
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

  it('stays in the middle when nothing stands there', () => {
    const point = { x: 195, y: 204 }
    expect(clearPoint(point, [box(0, 0, 390, 60), box(16, 281, 374, 335), box(0, 321, 390, 664)], size)).toBe(point)
  })

  it('stands beside the buttons with text at 125 %, with its record', () => {
    const walls = [box(0, 0, 390, 60), box(16, 83, 283, 137), box(16, 137, 116, 191), box(0, 177, 390, 664)]
    const point = clearPoint({ x: 195, y: 129 }, walls, size)
    for (const wall of walls) expect(overlap(hill(point, 40, 8), wall)).toBe(false)
  })

  it('has at least room for its name at 200 %', () => {
    const walls = [box(0, 0, 390, 60), box(16, 52, 374, 150), box(16, 150, 116, 204), box(0, 190, 390, 664)]
    const point = clearPoint({ x: 195, y: 136 }, walls, size)
    for (const wall of walls) expect(overlap(hill(point, 6, 14), wall)).toBe(false)
  })
})

describe('taps', () => {
  const hill = { id: 'hill', x: 100, y: 100, r: 10 }
  const near = { id: 'near', x: 130, y: 100, r: 40 }

  it('gives a name or a sleeve to its own place, whatever hill is behind', () => {
    expect(hitTest(100, 100, [{ id: 'name', x: 80, y: 90, w: 40, h: 20 }], [hill]).id).toBe('name')
  })

  it('opens a small hill from a thumb around it, the nearest one first', () => {
    expect(hitTest(100, 100 + TAP / 2, [], [hill]).id).toBe('hill')
    expect(hitTest(100, 100 + TAP / 2 + 1, [], [hill])).toBeNull()
    expect(hitTest(118, 100, [], [hill, near]).id).toBe('near')
    expect(hitTest(104, 100, [], [hill, near]).id).toBe('hill')
  })

  it('names the place in the middle', () => {
    expect(middleOf({ x: 125, y: 100 }, [hill, near]).id).toBe('near')
    expect(middleOf({ x: 0, y: 0 }, [])).toBeNull()
  })
})
