import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AccountControl from '../components/AccountControl'
import CollectionPassport from '../components/CollectionPassport'
import MusicPlayer from '../components/MusicPlayer'
import Onboarding from '../components/Onboarding'
import RecommendationPanel from '../components/RecommendationPanel'
import YoyakuLogin from '../components/YoyakuLogin'
import { addWant, checkSession } from '../lib/discogsApi'
import useStore from '../stores/useStore'

let server
let calls

beforeEach(() => {
  calls = []
  server = { discogs: true, user: null, personal: [200, { recommendations: [] }], leave: 200, heart: 200 }
  vi.stubGlobal('fetch', vi.fn(async (url, { method = 'GET' } = {}) => {
    calls.push(`${method} ${url}`)
    const [status, body] =
      url === '/api/auth/config' ? [200, { discogs: server.discogs }]
        : url.startsWith('/api/wantlist/') ? [server.heart, { ids: [] }]
        : method !== 'GET' ? [server.leave, {}]
          : url === '/api/auth/me' ? [200, { authenticated: !!server.user, user: server.user }]
            : server.personal
    return { ok: status < 300, status, json: async () => body }
  }))
  useStore.setState({ showYoyakuLogin: false, recommendationsOpen: true, wantlistIds: {} })
})

afterEach(async () => {
  await arrive({ user: null })
  vi.unstubAllGlobals()
})

const arrive = (state) => act(async () => {
  Object.assign(server, state)
  await checkSession()
})
const digger = { user: { discogs_username: 'digger', avatar_url: '' } }

describe('AccountControl', () => {
  it('offers the login, or nothing when the server has none', async () => {
    const { container } = render(<AccountControl />)
    await arrive({})
    await userEvent.click(screen.getByRole('button', { name: 'Login' }))
    expect(useStore.getState().showYoyakuLogin).toBe(true)
    await arrive({ discogs: false })
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('shows the name and signs out', async () => {
    render(<AccountControl />)
    await arrive(digger)
    await userEvent.click(screen.getByRole('button', { name: 'Account: digger' }))
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(calls).toContain('POST /api/auth/logout')
    expect(await screen.findByRole('button', { name: 'Login' })).toBeInTheDocument()
    expect(screen.queryByText('digger')).toBeNull()
  })

  it('deletes only after a confirmation, then says so', async () => {
    render(<AccountControl />)
    await arrive(digger)
    await userEvent.click(screen.getByRole('button', { name: 'Account: digger' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete my data' }))
    expect(calls).not.toContain('DELETE /api/auth/me')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete my data' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete my data' }))
    expect(calls.filter(c => c === 'DELETE /api/auth/me')).toHaveLength(1)
    expect(await screen.findByRole('status')).toHaveTextContent('Your data has been deleted.')
  })

  it('says when the deletion did not work', async () => {
    render(<AccountControl />)
    await arrive({ ...digger, leave: 500 })
    await userEvent.click(screen.getByRole('button', { name: 'Account: digger' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete my data' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete my data' }))
    expect(await screen.findByRole('status')).toHaveTextContent('did not work')
    expect(screen.getByRole('button', { name: 'Account: digger' })).toBeInTheDocument()
  })
})

describe('The other ways to the sign-in', () => {
  const login = () => screen.queryByLabelText('Login to your account')
  const explore = () => screen.getByLabelText('Skip and explore freely')
  const heart = () => screen.queryByLabelText('Add to Discogs wantlist')
  const recommendations = () => screen.queryByText('Recommendations')

  it('are on the welcome screen only when they lead somewhere', async () => {
    useStore.setState({ onboardingStep: 'vibe' })
    render(<Onboarding />)
    await arrive({ discogs: false })
    expect(login()).toBeNull()
    expect(explore()).toHaveClass('onboarding-login-btn') // the main button
    await arrive({ discogs: true })
    expect(login()).toHaveClass('onboarding-login-btn')
    expect(explore()).toHaveClass('onboarding-skip-link')
    await arrive(digger)
    expect(login()).toBeNull()
    await arrive({ user: null })
    await userEvent.click(login())
    expect(useStore.getState()).toMatchObject({ showYoyakuLogin: true, onboardingStep: 'complete' })
  })

  it.each(['full', 'minimized'])('are in the %s player only when they lead somewhere', async (size) => {
    useStore.setState({ currentTrack: { artist: 'A', title: 'T', discogsId: 5 }, playerQueue: [] })
    render(<MusicPlayer />)
    if (size === 'minimized') await userEvent.click(screen.getByLabelText('Minimize player'))
    await arrive({ discogs: false })
    expect(heart()).toBeNull()
    await arrive({ discogs: true })
    await userEvent.click(heart())
    expect(useStore.getState().showYoyakuLogin).toBe(true)
    expect(calls).not.toContain('PUT /api/wantlist/5')
  })

  it('are in the collection panel only when they lead somewhere', async () => {
    useStore.setState({
      passportOpen: true,
      recommendationsOpen: false,
      tasteProfile: {
        username: 'digger', total_releases: 1, wantlist_count: 0, diversity_score: 1, rarity_score: 1,
        genres: [], styles: [], decades: [], top_labels: [], gaps: [],
      },
    })
    render(<CollectionPassport />)
    await arrive({ discogs: false })
    expect(screen.getByText('Show on Map')).toBeInTheDocument()
    expect(recommendations()).toBeNull()
    await arrive({ discogs: true })
    await userEvent.click(recommendations())
    expect(useStore.getState().recommendationsOpen).toBe(true)
  })
})

describe('When Discogs no longer accepts the access of a visitor', () => {
  it('the heart goes back to what it was and opens the login panel', async () => {
    useStore.setState({ currentTrack: { artist: 'A', title: 'T', discogsId: 5 }, playerQueue: [] })
    render(<MusicPlayer />)
    await arrive({ ...digger, heart: 409 })
    await userEvent.click(screen.getByLabelText('Add to Discogs wantlist'))
    expect(calls).toContain('PUT /api/wantlist/5')
    expect(useStore.getState()).toMatchObject({ showYoyakuLogin: true, wantlistIds: {} })
  })

  it('the account menu offers to connect again and still signs out', async () => {
    render(<AccountControl />)
    await arrive({ ...digger, heart: 409 })
    await act(() => addWant(5))
    await userEvent.click(screen.getByText('digger'))
    await userEvent.click(screen.getByText('Connect Discogs again'))
    expect(useStore.getState().showYoyakuLogin).toBe(true)
    await userEvent.click(screen.getByText('digger'))
    await userEvent.click(screen.getByText('Sign out'))
    expect(calls).toContain('POST /api/auth/logout')
    expect(await screen.findByText('Login')).toBeInTheDocument()
  })

  it('the recommendations and the login panel offer to connect again', async () => {
    render(<><RecommendationPanel /><YoyakuLogin onClose={() => {}} /></>)
    await arrive({ ...digger, personal: [409, {}] })
    expect(await screen.findByRole('status')).toHaveTextContent(/connect it again/)
    expect(screen.getByText(/Please connect again/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Continue with Discogs' })).toHaveLength(2)
  })
})

describe('YoyakuLogin', () => {
  it('has the Discogs button only when the server offers it', async () => {
    render(<YoyakuLogin onClose={() => {}} />)
    await arrive({})
    expect(screen.getByRole('button', { name: 'Continue with Discogs' })).toBeInTheDocument()
    await arrive({ discogs: false })
    expect(screen.queryByRole('button', { name: 'Continue with Discogs' })).toBeNull()
    expect(screen.getByText(/not available at the moment/)).toBeInTheDocument()
  })
})

describe('RecommendationPanel', () => {
  it('asks a stranger to sign in, and calls nothing', async () => {
    render(<RecommendationPanel />)
    await arrive({})
    expect(calls).not.toContain('GET /api/recommendations/personal')
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Discogs' }))
    expect(useStore.getState()).toMatchObject({ recommendationsOpen: false, showYoyakuLogin: true })
  })

  it('shows what the server recommends', async () => {
    render(<RecommendationPanel />)
    const release = (id, title, score) => ({
      id, discogs_id: id + 100, title, artist: 'A', label: 'L', year: 1999, score,
      styles: '["Deep House"]', youtube_url: 'https://www.youtube.com/watch?v=abcdefghijk',
    })
    await arrive({ ...digger, personal: [200, { recommendations: [release(1, 'First', 4), release(2, 'Second', 3)] }] })
    expect(await screen.findByText('First')).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getAllByText('Deep House')).toHaveLength(2)
  })

  it.each([
    [[200, { recommendations: [], message: 'No releases found in your Discogs collection.' }], /No releases found/],
    [[429, {}], /Too many requests/],
    [[502, {}], /not available at the moment/],
  ])('invents nothing when there is nothing to show', async (personal, text) => {
    render(<RecommendationPanel />)
    await arrive({ ...digger, personal })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text))
  })
})
