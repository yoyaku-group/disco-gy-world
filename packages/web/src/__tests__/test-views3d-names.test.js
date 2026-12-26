// Owner: lot 4 (views3d). Names and sleeves: none on top of another, none cut.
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
