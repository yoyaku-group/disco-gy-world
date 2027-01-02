import { act, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import Vinyl from '../vinyl/Vinyl'
import { Miniature } from '../vision/Objects'

const viewer = vi.hoisted(() => ({ listeners: new Set(), current: { revision: 0, style: null } }))
vi.mock('#vinyl-compact', () => ({
  publishedStyle: () => viewer.current,
  followPublishedStyle: notify => {
    viewer.listeners.add(notify)
    return () => viewer.listeners.delete(notify)
  },
  compactFinish: (_rows, _format, style) => style && { css: style, gaps: [], bands: [] },
}))
vi.mock('../vinyl/render', () => ({ drawRecord: () => null }))

it('redraws an open platter on publication, replacement and undo, then stops listening', () => {
  const publish = (revision, style) => act(() => {
    viewer.current = { revision, style }
    viewer.listeners.forEach(notify => notify())
  })
  const item = { payload: { assets: {} }, sides: ['A'], display: [], miniature: { disc: 1, label: .33, spindle: .02 } }
  const { container, unmount } = render(<>
    <Vinyl record={{ sku: 'TEST', artists: [] }} desktop edition={{ tracks: [], assets: {} }} />
    <Miniature item={item} />
  </>)
  const disc = container.querySelector('.vinyl-disc')
  const stamp = container.querySelector('.dv-disc')
  const light = el => el.style.getPropertyValue('--record-light')
  const material = { black: .8, sheen: .4, reflection: .1, lightAngle: 10, labelLight: 1.2, rim: .3, ambient: 1, key: 1 }
  expect(disc.dataset.finish).toBeUndefined()
  publish(1, { ...material, spin: 15, '--vinyl-spin': '4s' })
  const before = light(stamp)
  expect(before).toMatch(/^conic-gradient/)
  expect(before).not.toContain('NaN')
  expect(before).toBe(light(container.querySelector('[data-part="Vinyl"]')))
  const first = disc.querySelector('canvas')
  expect(disc.dataset.finish).toBe('published')
  publish(2, { ...material, lightAngle: 40, spin: 20, '--vinyl-spin': '3s' })
  expect(light(stamp)).not.toBe(before)
  expect(stamp.style.getPropertyValue('--vinyl-spin')).toBe('3s')
  expect(disc.style.getPropertyValue('--vinyl-spin')).toBe('3s')
  expect(disc.querySelector('canvas')).not.toBe(first)
  publish(3, null)
  expect(light(stamp)).toBe('')
  expect(disc.dataset.finish).toBeUndefined()
  unmount()
  expect(viewer.listeners.size).toBe(0)
})
