import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Vinyl from '../vinyl/Vinyl'
import { Miniature } from '../vision/Objects'

import usePlayerStore from '../stores/usePlayerStore'

const mount = vi.hoisted(() => vi.fn())
vi.mock('#edition-scene', () => ({ mountDiscogsViewer: mount }))
vi.mock('camera-controls', () => ({}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('keeps the label full-size in cards and places it inside paper only in the crate', () => {
  const item = { raw: { format: 'Vinyl' }, payload: { assets: {} }, sides: ['A'], display: [{ paper: 'label.svg' }] }
  const { container } = render(<>
    <Vinyl record={{ sku: 'TEST', artists: [] }} desktop edition={{ tracks: [], assets: { labelA: 'label.svg' } }} />
    <Miniature item={item} />
    <Miniature item={item} crate />
  </>)
  expect(container.querySelector('.dv-mini:not(.dv-sleeve) > .dv-label img').getAttribute('src')).toBe('label.svg')
  expect(container.querySelector('.dv-sleeve > .dv-label img').getAttribute('src')).toBe('label.svg')
  expect(container.querySelector('.vinyl-turn > .vinyl-paper img').getAttribute('src')).toBe('label.svg')
  expect(container.querySelector('.vinyl-disc, .dv-disc, .vinyl-plane, canvas, [style*="gradient"]')).toBeNull()
})

it('preserves verified jackets and never cuts a sleeve image into a label', () => {
  const item = { raw: { format: 'Vinyl' }, payload: { assets: { cover_front: 'jacket.jpg' } }, sides: ['A', 'B'], display: [] }
  const { container } = render(<Miniature item={item} side="B" />)
  expect(container.querySelector('.dv-jacket')).toBeTruthy()
  expect(container.querySelector('.dv-label')).toBeNull()
})

it('only mounts the real scene on demand and routes an exact physical cut to the existing player', async () => {
  const proto = HTMLDialogElement.prototype
  const { showModal, close } = proto
  proto.showModal = vi.fn()
  proto.close = vi.fn()
  const scene = { ready: Promise.resolve(true), setActive: vi.fn(), dispose: vi.fn(), showSide: vi.fn() }
  mount.mockReturnValue(scene)
  const play = vi.fn()
  const original = usePlayerStore.getState()
  const record = { sku: 'TEST', artists: [], title: 'Physical' }
  const edition = { sku: record.sku, verified: true, discs: 2, payload: {}, tracks: [
    { position: 'A1', title: 'First' }, { position: 'A2', title: 'Silent' },
    { position: 'B1', title: 'Second' }, { position: 'C1', title: 'Third' },
  ] }
  usePlayerStore.setState({ play, tracks: { TEST: { list: [{ title: 'A1 First' }] } } })
  try {
    const { container, unmount } = render(<Vinyl record={record} desktop edition={edition} />)
    expect(mount).not.toHaveBeenCalled()
    fireEvent.click(container.querySelector('.vinyl-expand'))
    await waitFor(() => expect(container.querySelector('.vinyl-scene')?.dataset.live).toBe('true'))
    const [, item, callbacks] = mount.mock.calls[0]
    const gesture = i => callbacks.onActivate({ open: true, side: 'A', track: item.tracks[i].edition_track_id })
    act(() => { callbacks.onChange({ side: 'D', open: true }) })
    expect(container.querySelector('.vinyl-sides').textContent).toBe('ABC')
    expect(container.querySelector('.vinyl-sides [aria-pressed=true], .vinyl-paper, .vinyl-notes li')).toBeNull()
    act(() => { callbacks.onChange({ side: 'A', open: true }) })
    expect(container.querySelectorAll('.vinyl-notes li')).toHaveLength(2)
    expect(gesture(1)).toBe(false)
    expect(play).not.toHaveBeenCalled()
    act(() => { expect(gesture(0)).toBe(true) })
    expect(play).toHaveBeenCalledWith(record, 0)
    unmount()
    expect(scene.dispose).toHaveBeenCalledOnce()
    expect(gesture(0)).toBe(false)
    expect(play).toHaveBeenCalledOnce()
  } finally {
    usePlayerStore.setState(original, true)
    proto.showModal = showModal
    proto.close = close
  }
})
