import { act, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import Vinyl from '../vinyl/Vinyl'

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
  const { container, unmount } = render(<Vinyl record={{ sku: 'TEST', artists: [] }} desktop
    edition={{ tracks: [], assets: {} }} />)
  const disc = container.querySelector('.vinyl-disc')
  expect(disc.dataset.finish).toBeUndefined()
  publish(1, { '--vinyl-spin': '4s' })
  const first = disc.querySelector('canvas')
  expect(disc.dataset.finish).toBe('published')
  publish(2, { '--vinyl-spin': '3s' })
  expect(disc.style.getPropertyValue('--vinyl-spin')).toBe('3s')
  expect(disc.querySelector('canvas')).not.toBe(first)
  publish(3, null)
  expect(disc.dataset.finish).toBeUndefined()
  unmount()
  expect(viewer.listeners.size).toBe(0)
})
