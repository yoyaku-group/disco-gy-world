import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const KEY = 'world-youtube-choice'
const DAY = 24 * 60 * 60 * 1000
const daysAgo = days => new Date(Date.now() - days * DAY).toISOString()
const keep = answer => localStorage.setItem(KEY, typeof answer === 'string' ? answer : JSON.stringify(answer))
// All that the page has loaded, or would load, from somewhere else.
const elsewhere = () => [...document.querySelectorAll('[src]')].map(e => e.src).filter(src => src.startsWith('http'))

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

  it.each(['yes', 'no'])('counts for six months: %s', async (choice) => {
    keep({ choice, at: daysAgo(175), text: 1 })
    expect(await remembered()).toBe(choice)
  })

  it.each([
    ['nothing', ''],
    ['too old', { choice: 'yes', at: daysAgo(185), text: 1 }],
    ['given to another question', { choice: 'yes', at: daysAgo(1), text: 0 }],
    ['without a date', { choice: 'yes', text: 1 }],
    ['another word', { choice: true, at: daysAgo(1), text: 1 }],
    ['damaged', '{"choice":"yes"'],
    ['null', 'null'],
  ])('is asked again when it is %s', async (_, answer) => {
    keep(answer)
    expect(await remembered()).toBeUndefined()
  })
})

describe('the script of YouTube', () => {
  const load = async () => (await import('../player/youtube')).default.getState().load()
  const scripts = () => [...document.querySelectorAll('script')].map(e => e.src)

  it.each([['never asked', null], ['refused', 'no']])('is not asked for when %s, whoever calls', async (_, choice) => {
    if (choice) keep({ choice, at: daysAgo(1), text: 1 })
    await load()
    expect(scripts()).toEqual([])
  })

  it('is asked for after a yes', async () => {
    keep({ choice: 'yes', at: daysAgo(1), text: 1 })
    await load()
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

  it('asks before the first video, and loads nothing after a no', async () => {
    const { user, play, player } = await start()
    expect(elsewhere()).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()

    play()
    const question = screen.getByRole('dialog', { name: 'Play this video from YouTube?' })
    expect(elsewhere()).toEqual([])
    await user.click(within(question).getByRole('button', { name: 'No thanks' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(kept()).toMatchObject({ choice: 'no', text: 1 })
    expect(new Date(kept().at).getTime()).toBeGreaterThan(Date.now() - DAY)
    expect(player()).toMatchObject({ youtube: 'no', video: null, asking: null })
    expect(frame()).toBeNull()
    expect(elsewhere()).toEqual([])
  })

  it('plays after a yes, and a no takes YouTube out of the page', async () => {
    const { user, play, player } = await start()
    play()
    await user.click(screen.getByRole('button', { name: 'Allow and play' }))
    expect(kept()).toMatchObject({ choice: 'yes', text: 1 })
    expect(player()).toMatchObject({ youtube: 'yes', video: track })
    expect(frame().dataset.video).toBe('abcdefghijk')
    expect(elsewhere()).toContain('https://www.youtube.com/iframe_api')

    act(() => { window.location.hash = '#youtube-choice' })
    const question = await screen.findByRole('dialog', { name: 'Play videos from YouTube?' })
    expect(question.textContent).toContain('Your choice now: allowed, ')
    await user.click(within(question).getByRole('button', { name: 'No thanks' }))
    expect(player()).toMatchObject({ youtube: 'no', video: null })
    expect(elsewhere()).toEqual([])
    expect(window.location.hash).toBe('')
  })
})
