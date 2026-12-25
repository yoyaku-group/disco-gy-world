import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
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
  const remembered = async () => (await import('../lib/youtube')).default.getState().answer?.choice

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

describe('the player', () => {
  async function start() {
    const { default: useStore } = await import('../stores/useStore')
    const { default: MusicPlayer } = await import('../components/MusicPlayer')
    const { default: YouTubeChoice } = await import('../components/YouTubeChoice')
    const track = { artist: 'Nora Plume', title: 'First Light', youtube: 'https://www.youtube.com/watch?v=abcdefghijk' }
    useStore.setState({ playerQueue: [track], currentTrack: track })
    render(<><MusicPlayer /><YouTubeChoice /></>)
    return userEvent.setup()
  }
  const kept = () => JSON.parse(localStorage.getItem(KEY))

  it('asks before the first video, and loads nothing after a no', async () => {
    const user = await start()
    expect(elsewhere()).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Play' }))
    const question = screen.getByRole('dialog', { name: 'Play this video from YouTube?' })
    expect(elsewhere()).toEqual([])
    await user.click(within(question).getByRole('button', { name: 'No thanks' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(/YouTube is off here\./)).toBeTruthy()
    expect(kept()).toMatchObject({ choice: 'no', text: 1 })
    expect(new Date(kept().at).getTime()).toBeGreaterThan(Date.now() - DAY)
    expect(elsewhere()).toEqual([])
  })

  it('plays after a yes, and a no takes YouTube out of the page', async () => {
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Play' }))
    await user.click(screen.getByRole('button', { name: 'Allow and play' }))
    expect(kept()).toMatchObject({ choice: 'yes', text: 1 })
    expect(elsewhere()).toContain('https://www.youtube.com/iframe_api')

    // What the script of YouTube does once loaded.
    const player = { stopVideo: vi.fn(), destroy: vi.fn() }
    window.YT = { Player: vi.fn(function () { return player }) }
    window.onYouTubeIframeAPIReady()
    await vi.waitFor(() => expect(window.YT.Player).toHaveBeenCalledOnce())
    const [, options] = window.YT.Player.mock.calls[0]
    expect(options).toMatchObject({ host: 'https://www.youtube-nocookie.com', videoId: 'abcdefghijk' })

    window.location.hash = '#youtube-choice'
    const question = await screen.findByRole('dialog', { name: 'Play videos from YouTube?' })
    expect(question.textContent).toContain('Your choice now: allowed, ')
    await user.click(within(question).getByRole('button', { name: 'No thanks' }))
    expect(player.destroy).toHaveBeenCalled()
    expect(elsewhere()).toEqual([])
    expect(window.location.hash).toBe('')
    expect(screen.getByRole('button', { name: 'Change my choice' })).toBeTruthy()
  })
})
