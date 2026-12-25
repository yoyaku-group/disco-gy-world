import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GenrePanel from '../components/GenrePanel'
import useStore from '../stores/useStore'

const GENRE = { slug: 'techno', name: 'Techno', scene: 'Techno', biome: 'techno', year: 1990 }
const RELEASES = [1, 2, 3].map(id => ({
  id, title: `Title ${id}`, artist: `Artist ${id}`, year: '1994', styles: ['Techno'], label: null,
}))

let covers // one answer per call: [status, body, Retry-After]
let calls

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (!url.startsWith('/api/artwork')) return { ok: true, json: async () => ({ releases: RELEASES }) }
    calls.push(url.split('=')[1])
    const [status, body, after] = covers.shift()
    return {
      ok: status < 300, status, json: async () => body, headers: new Headers(after && { 'Retry-After': after }),
    }
  }))
  useStore.setState({ activeGenre: GENRE, genres: [GENRE], links: [], releases: {} })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const later = (seconds) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
const art = (...ids) => Object.fromEntries(ids.map(id => [id, { thumb: `https://img.example/${id}.jpg` }]))
const shown = (container) => [...container.querySelectorAll('.release-art img')].map(img => img.src.at(-5))

describe('covers of the genre panel', () => {
  it('asks once when the server has them all', async () => {
    covers = [[200, { artwork: art(1, 2, 3) }]]
    const { container } = render(<GenrePanel />)
    await later(600)
    expect(shown(container)).toEqual(['1', '2', '3'])
    expect(calls).toEqual(['1,2,3'])
  })

  it('asks for the others when the server says', async () => {
    covers = [
      [200, { artwork: art(1), retry_after: 20 }],
      [429, { detail: 'Too many requests.' }, '30'],
      [200, { artwork: art(2, 3) }],
    ]
    const { container } = render(<GenrePanel />)
    await later(19)
    expect(shown(container)).toEqual(['1'])
    expect(calls).toEqual(['1,2,3'])
    await later(2)
    expect(calls).toEqual(['1,2,3', '2,3'])
    await later(31)
    expect(calls).toEqual(['1,2,3', '2,3', '2,3'])
    expect(shown(container)).toEqual(['1', '2', '3'])
  })

  it('does not insist, and stops when the panel closes', async () => {
    covers = Array.from({ length: 20 }, () => [429, {}, '1'])
    const { unmount } = render(<GenrePanel />)
    await later(600)
    expect(calls).toHaveLength(4)
    unmount()
    calls = []
    const second = render(<GenrePanel />)
    await later(1)
    second.unmount()
    await later(600)
    expect(calls).toHaveLength(1)
  })

  it('stays quiet without an API', async () => {
    covers = [[502, null]]
    const { container } = render(<GenrePanel />)
    await later(600)
    expect(calls).toHaveLength(1)
    expect(shown(container)).toEqual([])
    expect(container.querySelectorAll('.tracks li').length).toBe(3)
  })
})
