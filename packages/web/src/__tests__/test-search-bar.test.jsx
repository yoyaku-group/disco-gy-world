import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SearchBar from '../components/SearchBar'
import useStore from '../stores/useStore'

const GENRE = { slug: 'techno', name: 'Techno', scene: 'Techno', color: '#00e5ff' }
const label = (name) => ({ genres: [], artists: [], labels: [{ name, release_count: 12 }] })

let answers // one per question: [status, body, Retry-After]
let asked

beforeEach(() => {
  vi.useFakeTimers()
  asked = []
  // An answer takes a moment, and none comes once the question is given up.
  vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((resolve, reject) => {
    asked.push(new URL(url, 'http://localhost').searchParams.get('q'))
    const [status, body, after] = answers.shift()
    signal.addEventListener('abort', () => reject(signal.reason))
    setTimeout(() => resolve(new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status, headers: after ? { 'Retry-After': after } : {} },
    )), 100)
  })))
  useStore.setState({ genres: [GENRE] })
  render(<SearchBar />)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const later = (seconds) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
const box = () => screen.getByRole('combobox', { name: 'Search DiscoWorld' })
const type = async (word) => {
  fireEvent.change(box(), { target: { value: word } })
  await later(0.4)
}
const list = () => screen.queryByRole('listbox')
const shown = () => [...document.querySelectorAll('.searchbar-result-name')].map(name => name.textContent)
const said = () => screen.queryByRole('status')?.textContent ?? ''

describe('search box', () => {
  it('asks once when the server answers', async () => {
    answers = [[200, label('Warp Records')]]
    await type('warp')
    expect(shown()).toEqual(['Warp Records'])
    await later(60)
    expect(asked).toEqual(['warp'])
    expect(said()).toBe('')
  })

  it('asks again when the server is busy, and says so meanwhile', async () => {
    answers = [[200, label('Basic Channel')], [503, {}, '2'], [200, label('Warp Records')]]
    await type('basic')
    await type('warp')
    expect(said()).toBe('The search is busy, trying again…')
    expect(shown()).toEqual([])
    await later(3)
    expect(asked).toEqual(['basic', 'warp', 'warp'])
    expect(shown()).toEqual(['Warp Records'])
    expect(said()).toBe('')
  })

  it('waits as long as the server wants', async () => {
    answers = [[429, {}, '7'], [200, label('Warp Records')]]
    await type('warp')
    await later(6)
    expect(asked).toHaveLength(1)
    await later(1)
    expect(asked).toHaveLength(2)
    expect(shown()).toEqual(['Warp Records'])
  })

  it('does not ask a third time, and keeps the genres', async () => {
    answers = [[503, {}, '2'], [503, {}, '2']]
    await type('techno')
    await later(60)
    expect(asked).toHaveLength(2)
    expect(shown()).toEqual(['Techno'])
    expect(said()).toBe('The search is busy. Please try again in a moment.')
  })

  it('says the same when the second question fails otherwise', async () => {
    answers = [[503, {}, '2'], [502, '<html>']]
    await type('warp')
    await later(60)
    expect(said()).toBe('The search is busy. Please try again in a moment.')
  })

  it('forgets the question when another one is typed', async () => {
    answers = [[503, {}, '2'], [200, label('Basic Channel')]]
    await type('warp')
    await type('basic')
    expect(shown()).toEqual(['Basic Channel'])
    expect(said()).toBe('')
    await later(60)
    expect(asked).toEqual(['warp', 'basic'])
    expect(shown()).toEqual(['Basic Channel'])
  })

  it('forgets the question when the word is deleted or the box is closed', async () => {
    answers = [[503, {}, '2'], [503, {}, '2']]
    await type('warp')
    await type('w')
    await later(60)
    await type('warp')
    fireEvent.keyDown(box(), { key: 'Escape' })
    await later(60)
    expect(asked).toEqual(['warp', 'warp'])
    expect(list()).toBeNull()
    expect(document.querySelector('.searchbar-spinner')).toBeNull()
  })

  it('does not open again by itself', async () => {
    answers = [[503, {}, '2'], [200, label('Warp Records')]]
    await type('warp')
    fireEvent.mouseDown(document.body)
    await later(60)
    expect(list()).toBeNull()
    fireEvent.focus(box())
    expect(shown()).toEqual(['Warp Records'])
    fireEvent.change(box(), { target: { value: 'basic' } })
    fireEvent.keyDown(box(), { key: 'Escape' })
    await later(60)
    expect(asked).toHaveLength(2)
    expect(list()).toBeNull()
  })

  it('stays quiet without an API', async () => {
    answers = [[502, '<html>']]
    await type('techno')
    await later(60)
    expect(asked).toHaveLength(1)
    expect(shown()).toEqual(['Techno'])
    expect(said()).toBe('')
  })
})
