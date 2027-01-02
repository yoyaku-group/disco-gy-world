import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const KEY = 'world-youtube-choice'
const DAY = 24 * 60 * 60 * 1000
const daysAgo = days => new Date(Date.now() - days * DAY).toISOString()
const keep = answer => localStorage.setItem(KEY, typeof answer === 'string' ? answer : JSON.stringify(answer))
// All that the page has loaded, or would load, from somewhere else.
const elsewhere = () => [...document.querySelectorAll('[src]')].map(e => e.src).filter(src => src.startsWith('http') && !src.startsWith(location.origin))

beforeEach(() => {
  localStorage.clear()
  vi.resetModules() // the answer is read when the module is
  // jsdom does not know modal dialogs
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup()
  document.querySelectorAll('script').forEach(s => s.remove())
  window.location.hash = ''
})

describe('the answer kept on the device', () => {
  const remembered = async () => (await import('../player/youtube')).default.getState().answer?.choice

  it.each([['yes', 175], ['no', 175], ['no', 900]])('counts: %s, %i days ago', async (choice, days) => {
    keep({ choice, at: daysAgo(days), text: 1 })
    expect(await remembered()).toBe(choice)
  })

  it.each([
    ['nothing', ''],
    ['an old yes', { choice: 'yes', at: daysAgo(185), text: 1 }],
    ['given to another question', { choice: 'yes', at: daysAgo(1), text: 0 }],
    ['a yes without a date', { choice: 'yes', text: 1 }],
    ['another word', { choice: true, at: daysAgo(1), text: 1 }],
    ['damaged', '{"choice":"yes"'],
    ['null', 'null'],
  ])('is no answer when it is %s', async (_, answer) => {
    keep(answer)
    expect(await remembered()).toBeUndefined()
  })
})

describe('the script of YouTube', () => {
  const load = async () => (await import('../player/youtube')).default.getState().load()
  const scripts = () => [...document.querySelectorAll('script')].map(e => e.src)

  it.each([['nothing was played', null], ['videos are off', 'no']])('is not asked for when %s, whoever calls', async (_, choice) => {
    if (choice) keep({ choice, at: daysAgo(1), text: 1 })
    await load()
    expect(scripts()).toEqual([])
  })

  it('is asked for after a tap on Play, and nothing is written down', async () => {
    const youtube = (await import('../player/youtube')).default
    expect(youtube.getState().start()).toBe(true)
    await load()
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(scripts()).toEqual(['https://www.youtube.com/iframe_api'])
  })
})

describe('a video of our selection', () => {
  const track = { artist: 'Nora Plume', title: 'First Light', video: 'abcdefghijk' }

  async function start() {
    const { default: usePlayerStore } = await import('../stores/usePlayerStore')
    const { default: SelectionSleeve } = await import('../player/SelectionSleeve')
    const { default: YouTubeChoice } = await import('../player/YouTubeChoice')
    render(<><SelectionSleeve track={track} front /><YouTubeChoice /></>)
    const play = () => act(() => usePlayerStore.getState().playVideo(track))
    return { user: userEvent.setup(), play, player: () => usePlayerStore.getState() }
  }
  const kept = () => JSON.parse(localStorage.getItem(KEY))
  const frame = () => document.querySelector('[data-part="YouTubeFrame"]')

  it('plays at the first tap, without a question', async () => {
    const { play, player } = await start()
    expect(elsewhere()).toEqual([])
    play()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(player()).toMatchObject({ youtube: 'yes', video: track })
    expect(frame().dataset.video).toBe('abcdefghijk')
    expect(elsewhere()).toContain('https://www.youtube.com/iframe_api')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('leaves the page once videos are switched off, and comes back with them', async () => {
    const { user, play, player } = await start()
    play()
    act(() => { window.location.hash = '#youtube-choice' })
    const question = await screen.findByRole('dialog', { name: 'Play videos from YouTube?' })
    await user.click(within(question).getByRole('button', { name: 'No thanks' }))
    expect(kept()).toMatchObject({ choice: 'no', text: 1 })
    expect(player()).toMatchObject({ youtube: 'no', video: null })
    expect(elsewhere()).toEqual([])
    expect(window.location.hash).toBe('')

    play() // a no stays a no, whatever is tapped
    expect(frame()).toBeNull()
    expect(elsewhere()).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Change my choice' }))
    const again = screen.getByRole('dialog', { name: 'Play videos from YouTube?' })
    expect(again.textContent).toContain('Your choice now: refused, ')
    await user.click(within(again).getByRole('button', { name: 'Allow' }))
    play()
    expect(frame().dataset.video).toBe('abcdefghijk')
  })
})
