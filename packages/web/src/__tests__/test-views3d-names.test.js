// Names and sleeves: none on top of another, none cut, no sleeve without its name, and none
// that jumps while the map moves.
import { describe, expect, it } from 'vitest'
import { layoutNames } from '../components/Names'

const measure = (text) => text.length * 8
const screen = { width: 390, height: 600, measure }
const item = (id, x, y, more = {}) => ({ id, kind: 'genre', name: id, count: '', strong: false, x, y, priority: 0, ...more })
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const inside = (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= screen.width && b.y + b.h <= screen.height

describe('layoutNames', () => {
  it('keeps the name that matters more when two would touch', () => {
    const { names } = layoutNames([item('small', 100, 100), item('great', 110, 105, { priority: 2 })], screen)
    expect(names.map((n) => n.text)).toEqual(['great'])
  })

  it('cuts no name at an edge and hides none under a panel', () => {
    const blocked = [{ x: 0, y: 400, w: 390, h: 200 }]
    const { names } = layoutNames([item('at the edge', 5, 100), item('under the panel', 200, 450), item('fine', 200, 200)], { ...screen, blocked })
    expect(names.map((n) => n.text)).toEqual(['fine'])
  })

  it('pushes a family name back inside', () => {
    const { boxes } = layoutNames([item('Family of five', 5, 100, { inside: true })], screen)
    expect(boxes).toHaveLength(1)
    expect(inside(boxes[0])).toBe(true)
  })

  it('shows a sleeve with its name under it, and moves the name beside when that spot is taken', () => {
    const sleeve = { x: 200, y: 200, s: 30, tint: 'red' }
    const stocked = item('meadow', 200, 190, { sleeve, under: 214, count: '12', priority: 5 })
    const alone = layoutNames([stocked], screen)
    expect(alone.sleeves).toEqual([sleeve])
    expect(alone.names[0].y).toBe(214)
    const crowded = layoutNames([stocked, item('neighbour', 200, 214, { priority: 9 })], screen)
    expect(crowded.names.map((n) => n.text)).toEqual(['neighbour', 'meadow'])
    expect(crowded.names[1].y).toBe(185)
    const [first, ...rest] = crowded.boxes.filter((b) => b.id === 'neighbour')
    expect(rest).toEqual([])
    for (const box of crowded.boxes.filter((b) => b.id === 'meadow')) expect(overlap(box, first)).toBe(false)
  })

  it('never lays one thing on another on a full map', () => {
    const items = Array.from({ length: 60 }, (_, i) => item(`place ${i}`, (i * 67) % 390, (i * 41) % 600,
      { priority: i % 7, ...(i % 3 === 0 && { sleeve: { x: (i * 67) % 390, y: (i * 41) % 600, s: 30 }, under: ((i * 41) % 600) + 14 }) }))
    const { boxes } = layoutNames(items, screen)
    expect(boxes.length).toBeGreaterThan(10)
    for (const box of boxes) expect(inside(box), box.id).toBe(true)
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (boxes[i].id !== boxes[j].id) expect(overlap(boxes[i], boxes[j]), `${boxes[i].id} / ${boxes[j].id}`).toBe(false)
      }
    }
  })
})

const record = (id, x, y, more = {}) => item(id, x, y + 8, { strong: true, count: '12', sleeve: { x, y, s: 30, tint: 'red' }, under: y + 10, ...more })
const sizeOf = ({ x, y, w, h }) => ({ x, y, w, h })
/** The sleeve and the name of a place on screen. */
const boxesOf = (boxes, id) => {
  const own = boxes.filter((b) => b.id === id)
  return { sleeve: own.find((b) => b.w === b.h), name: own.find((b) => b.w !== b.h) }
}

describe('a sleeve and its name', () => {
  // A full map: more records than there is room for.
  const crowd = Array.from({ length: 70 }, (_, i) => record(`genre number ${i}`, (i * 89) % 380 + 5, (i * 53) % 560 + 35, { priority: 70 - i }))

  it('come together or not at all', () => {
    const { boxes, sleeves } = layoutNames(crowd, screen)
    expect(sleeves.length).toBeGreaterThan(8)
    for (const { id } of boxes) expect(boxesOf(boxes, id).name, id).toBeTruthy()
  })

  it('leave the name alone on its hill when there is room for nothing more', () => {
    const wall = [{ x: 0, y: 0, w: 390, h: 195 }]
    const { boxes, sleeves } = layoutNames([record('meadow', 200, 200)], { ...screen, blocked: wall })
    expect(sleeves).toEqual([])
    expect(boxes).toHaveLength(1)
  })

  it('stand together: another sleeve is never nearer to a name beside or over its own', () => {
    const { boxes } = layoutNames(crowd, screen)
    const away = (a, b) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h))
    for (const { id } of boxes) {
      const { sleeve, name } = boxesOf(boxes, id)
      if (!sleeve || name.y > sleeve.y + sleeve.h) continue
      for (const other of boxes.filter((b) => b.w === b.h && b.id !== id)) {
        expect(away(name, other), `${id} beside ${other.id}`).toBeGreaterThanOrEqual(away(name, sleeve))
      }
    }
  })

  it('make room for a neighbour when the name has somewhere else to go', () => {
    // Under its own sleeve the first name would lie on the second one.
    const [first, second] = [record('first', 200, 200, { priority: 2 }), record('second', 200, 246, { priority: 1 })]
    const { sleeves, names } = layoutNames([first, second], screen)
    expect(sleeves).toHaveLength(2)
    expect(names.map((n) => n.text)).toEqual(['first', 'second'])
  })

  it('do not lie on the hill of another place', () => {
    const mine = { x: 180, y: 195, w: 40, h: 30 }
    const theirs = { x: 215, y: 195, w: 120, h: 40 }
    const { boxes } = layoutNames([record('a rather long name', 200, 200, { ground: mine, soft: [mine, theirs] })], screen)
    const { name } = boxesOf(boxes, 'a rather long name')
    expect(name.x + name.w).toBeLessThan(theirs.x + 0.2 * name.w + 1)
  })
})

describe('while the map moves', () => {
  const start = [record('meadow', 120, 200, { priority: 3 }), record('birdtape', 150, 330, { priority: 2 }), item('pale', 300, 300)]
  const at = (dx, dy, items = start) => items.map((i) => ({
    ...i, x: i.x + dx, y: i.y + dy, under: i.under + dy, sleeve: i.sleeve && { ...i.sleeve, x: i.sleeve.x + dx, y: i.sleeve.y + dy } }))

  it('each name goes with its hill', () => {
    // Under the first sleeve a wall leaves room beside it only.
    const first = layoutNames(start, { ...screen, blocked: [{ x: 60, y: 201, w: 120, h: 8 }] })
    const before = boxesOf(first.boxes, 'meadow')
    expect(before.name.y).toBeLessThan(before.sleeve.y + before.sleeve.h)
    // The wall is gone: a new choice would put the name back under its sleeve.
    const moved = layoutNames(at(30, 12), { ...screen, kept: first.kept, moving: true, choose: false })
    expect(moved.names.map((n) => n.text).sort()).toEqual(first.names.map((n) => n.text).sort())
    for (const box of first.boxes) {
      const now = moved.boxes.find((b) => b.id === box.id && b.w === box.w)
      expect([now.x - box.x, now.y - box.y], box.id).toEqual([expect.closeTo(30, 6), expect.closeTo(12, 6)])
    }
  })

  it('a name beside its sleeve stays beside it when both grow', () => {
    const wall = [{ x: 60, y: 201, w: 120, h: 8 }]
    const first = layoutNames([start[0]], { ...screen, blocked: wall })
    const { sleeve, name } = boxesOf(first.boxes, 'meadow')
    const grown = layoutNames([{ ...start[0], sleeve: { ...start[0].sleeve, s: 46 } }], { ...screen, kept: first.kept, moving: true, choose: false })
    const now = boxesOf(grown.boxes, 'meadow')
    expect(now.name.x - (now.sleeve.x + now.sleeve.w)).toBeCloseTo(name.x - (sleeve.x + sleeve.w), 6)
  })

  it('nobody moves for what comes into view, and it gets the room there is', () => {
    const first = layoutNames(start, screen)
    const next = [...start, record('great', 122, 205, { priority: 9 }), record('far', 300, 450, { priority: 9 })]
    const waiting = layoutNames(next, { ...screen, kept: first.kept, moving: true, choose: false })
    expect(waiting.boxes.map(sizeOf)).toEqual(first.boxes.map(sizeOf))
    const chosen = layoutNames(next, { ...screen, kept: first.kept, moving: true })
    for (const box of first.boxes) expect(chosen.boxes.map(sizeOf)).toContainEqual(sizeOf(box))
    expect(boxesOf(chosen.boxes, 'far').sleeve).toBeTruthy()
    // At rest the place with more to hear comes first again.
    const rest = layoutNames(next, { ...screen, kept: chosen.kept })
    expect(boxesOf(rest.boxes, 'great').sleeve).toBeTruthy()
  })

  it('a name goes when the map brings it over one that matters more', () => {
    const first = layoutNames([start[0], start[1]], screen)
    const together = [start[0], { ...start[1], x: 122, y: 213, under: 214, sleeve: { ...start[1].sleeve, x: 122, y: 204 } }]
    const { names } = layoutNames(together, { ...screen, kept: first.kept, moving: true, choose: false })
    expect(names.map((n) => n.text)).toEqual(['meadow'])
  })

  it('and at rest a name stays where it is still well placed', () => {
    const first = layoutNames(start, screen)
    const again = layoutNames(at(3, 2), { ...screen, kept: first.kept })
    expect(again.boxes.map(({ id, x, y }) => [id, x, y])).toEqual(first.boxes.map(({ id, x, y }) => [id, expect.closeTo(x + 3, 6), expect.closeTo(y + 2, 6)]))
  })
})
