import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TrackList from '../player/TrackList'
import usePlayerStore from '../stores/usePlayerStore'

const empty = usePlayerStore.getState()
const say = (entry) => act(() => usePlayerStore.setState({ tracks: { ZZT001: entry } }))
const kept = (container) => container.querySelector('.track-wait')

describe('TrackList', () => {
  beforeEach(() => usePlayerStore.setState({ ...empty, tracks: {}, prepare: vi.fn() }, true))
  afterEach(() => { cleanup(); usePlayerStore.setState(empty, true) })

  it('keeps the room of a list on its way, then gives it to the list', () => {
    const { container } = render(<TrackList sku="ZZT001" awaited />)
    expect(kept(container)).not.toBeNull()
    say({ status: 'ok', list: [{ title: 'A1 Opening', url: 'https://shop.invalid/a1.mp3' }] })
    expect(kept(container)).toBeNull()
    expect(screen.getByRole('button', { name: /Opening/ })).toBeTruthy()
  })

  it('keeps none for a record without excerpts, nor for a list that failed', () => {
    const { container, rerender } = render(<TrackList sku="ZZT001" />)
    expect(kept(container)).toBeNull()
    rerender(<TrackList sku="ZZT001" awaited />)
    say({ status: 'failed', list: [] })
    expect(kept(container)).toBeNull()
  })
})
