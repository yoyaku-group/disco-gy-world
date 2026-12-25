import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const UNUSED_KEY = 'discoworld-session-token'
const DIGGER = { discogs_username: 'digger', avatar_url: '' }

let api
let calls
let answers

/** Answer by "METHOD path". An Error is thrown; a list gives one answer per call. */
function fakeFetch(url, options = {}) {
  const key = `${options.method || 'GET'} ${url}`
  calls.push({ key, options })
  const given = answers[key.split('?')[0]]
  const answer = Array.isArray(given) ? given.shift() : given
  if (answer instanceof Error) return Promise.reject(answer)
  const { status = 200, body = {}, ...rest } = answer || { status: 404 }
  return Promise.resolve({ ok: status < 300, status, json: async () => body, ...rest })
}

const signedIn = () => {
  answers['GET /api/auth/config'] = { body: { discogs: true } }
  answers['GET /api/auth/me'] = { body: { authenticated: true, user: DIGGER } }
}

beforeEach(async () => {
  calls = []
  answers = {
    'GET /api/auth/config': { body: { discogs: true } },
    'GET /api/auth/me': { body: { authenticated: false, user: null } },
  }
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  sessionStorage.clear()
  localStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.resetModules()
  api = await import('../lib/discogsApi')
})

afterEach(() => vi.unstubAllGlobals())

describe('checkSession', () => {
  it('knows nobody before the server answers', () => {
    expect(api.getSession()).toEqual(
      { ready: false, available: false, user: null, reconnect: false, problem: null })
    expect(api.isSignedIn()).toBe(false)
  })

  it('reads who is signed in from the server', async () => {
    signedIn()
    expect(await api.checkSession()).toMatchObject({ ready: true, available: true, user: DIGGER })
    expect(api.isSignedIn()).toBe(true)
  })

  it('keeps nothing in the storage of the browser', async () => {
    sessionStorage.setItem(UNUSED_KEY, 'old')
    signedIn()
    await api.checkSession()
    expect(sessionStorage.length).toBe(0)
    expect(localStorage.length).toBe(0)
    expect(calls.map(c => c.key)).toEqual(['GET /api/auth/config', 'GET /api/auth/me'])
  })

  it('says when the server offers no sign-in', async () => {
    answers['GET /api/auth/config'] = { body: { discogs: false } }
    expect(await api.checkSession()).toMatchObject({ ready: true, available: false, user: null })
  })

  it('works without an API', async () => {
    const page = { json: async () => { throw new SyntaxError('a web page') } }
    answers['GET /api/auth/config'] = page
    answers['GET /api/auth/me'] = { status: 404 }
    expect(await api.checkSession()).toMatchObject({ ready: true, available: false, user: null })
    expect(calls).toHaveLength(2)
  })

  describe('when the server does not answer', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    const check = async () => {
      const checked = api.checkSession()
      await vi.advanceTimersByTimeAsync(10_000)
      return checked
    }

    it.each([['429', { status: 429 }], ['502', { status: 502 }], ['nothing', new Error('offline')]])(
      'asks once more after %s', async (_, refusal) => {
        answers['GET /api/auth/config'] = [refusal, { body: { discogs: true } }]
        answers['GET /api/auth/me'] = [refusal, { body: { authenticated: true, user: DIGGER } }]
        expect(await check()).toMatchObject({ ready: true, available: true, user: DIGGER })
        expect(calls).toHaveLength(4)
      })

    it('asks again only what had no answer', async () => {
      signedIn()
      answers['GET /api/auth/me'] = [{ status: 429 }, answers['GET /api/auth/me']]
      expect(await check()).toMatchObject({ available: true, user: DIGGER })
      expect(calls.map(c => c.key)).toEqual(
        ['GET /api/auth/config', 'GET /api/auth/me', 'GET /api/auth/me'])
    })

    it('keeps what it knew, and does not insist', async () => {
      signedIn()
      await check()
      calls = []
      answers['GET /api/auth/config'] = new Error('offline')
      answers['GET /api/auth/me'] = { status: 429 }
      expect(await check()).toMatchObject({ ready: true, available: true, user: DIGGER })
      expect(calls).toHaveLength(4)
    })

    it('offers nothing when it never answered', async () => {
      answers['GET /api/auth/config'] = answers['GET /api/auth/me'] = { status: 502 }
      expect(await check()).toMatchObject({ ready: true, available: false, user: null })
    })
  })

  it('tells the listeners, until they stop', async () => {
    const listener = vi.fn()
    const stop = api.subscribeSession(listener)
    signedIn()
    await api.checkSession()
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    await api.checkSession()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('sign-in', () => {
  const withLocation = (href) => {
    const url = new URL(href)
    const location = {
      href, pathname: url.pathname, search: url.search, hash: url.hash, assign: vi.fn(), replace: vi.fn(),
    }
    vi.stubGlobal('window', { ...window, location, history: { replaceState: vi.fn() } })
    return location
  }

  it('goes to Discogs and names the page to come back to', async () => {
    const location = withLocation('https://world.example/?genre=techno&year=1994#path=a')
    answers['GET /api/auth/discogs/login'] = { body: { authorize_url: 'https://www.discogs.com/oauth/authorize?oauth_token=t' } }
    expect(await api.initiateLogin()).toBe(true)
    expect(calls[0].key).toBe(
      'GET /api/auth/discogs/login?return_to=%2F%3Fgenre%3Dtechno%26year%3D1994%23path%3Da')
    expect(location.assign).toHaveBeenCalledWith('https://www.discogs.com/oauth/authorize?oauth_token=t')
  })

  it('stays here when it cannot start', async () => {
    const location = withLocation('https://world.example/')
    answers['GET /api/auth/discogs/login'] = { status: 502 }
    expect(await api.initiateLogin()).toBe(false)
    expect(location.assign).not.toHaveBeenCalled()
  })

  it('reads how it ended, then cleans the address', async () => {
    window.history.replaceState({}, '', '/?genre=techno&sign_in=cancelled#path=a')
    expect(await api.finishLogin()).toBe('cancelled')
    expect(window.location.search + window.location.hash).toBe('?genre=techno#path=a')
    expect(api.getSession().problem).toBe('cancelled')
    api.clearLoginProblem()
    expect(api.getSession().problem).toBe(null)
  })

  it('knows only its own words', async () => {
    window.history.replaceState({}, '', '/?sign_in=<b>anything</b>')
    expect(await api.finishLogin()).toBe('failed')
  })

  it('does nothing on a normal visit', async () => {
    window.history.replaceState({}, '', '/?genre=techno')
    expect(await api.finishLogin()).toBe(null)
    expect(window.location.search).toBe('?genre=techno')
    expect(calls).toEqual([])
  })

  it('hands the answer of Discogs to the server when the page received it', async () => {
    const location = withLocation('https://world.example/api/auth/discogs/callback?oauth_token=t&oauth_verifier=v')
    answers['GET /api/auth/discogs/callback'] = { redirected: true, url: 'https://world.example/?genre=techno' }
    expect(await api.finishLogin()).toBe(null)
    expect(calls[0].key).toBe('GET /api/auth/discogs/callback?oauth_token=t&oauth_verifier=v')
    expect(location.replace).toHaveBeenCalledWith('https://world.example/?genre=techno')
  })

  it('says so when that does not work', async () => {
    withLocation('https://world.example/api/auth/discogs/callback?oauth_token=t&oauth_verifier=v')
    answers['GET /api/auth/discogs/callback'] = new Error('offline')
    expect(await api.finishLogin()).toBe('failed')
  })
})

describe('leaving', () => {
  beforeEach(async () => {
    signedIn()
    await api.checkSession()
    calls = []
  })

  it.each([
    ['logout', 'POST /api/auth/logout'],
    ['logoutEverywhere', 'POST /api/auth/logout-everywhere'],
    ['deleteMyData', 'DELETE /api/auth/me'],
  ])('%s asks the server and forgets the visitor', async (name, key) => {
    answers[key] = {}
    expect(await api[name]()).toBe(true)
    expect(calls.map(c => c.key)).toEqual([key])
    expect(api.isSignedIn()).toBe(false)
  })

  it.each(['logout', 'logoutEverywhere', 'deleteMyData'])('%s says when it failed', async (name) => {
    answers = Object.fromEntries(
      ['POST /api/auth/logout', 'POST /api/auth/logout-everywhere', 'DELETE /api/auth/me'].map(k => [k, { status: 500 }]))
    expect(await api[name]()).toBe(false)
    expect(api.isSignedIn()).toBe(true)
  })

  it('does not claim a deletion the server refused because the session ended', async () => {
    answers['DELETE /api/auth/me'] = { status: 401 }
    expect(await api.deleteMyData()).toBe(false)
    expect(api.isSignedIn()).toBe(false)
  })

  it('also drops the profile kept in this browser', async () => {
    localStorage.setItem('discoworld-discogs-cache', '{}')
    answers['DELETE /api/auth/me'] = {}
    await api.deleteMyData()
    expect(localStorage.length).toBe(0)
  })
})

describe('wantlist', () => {
  it('asks nothing for a stranger', async () => {
    await api.checkSession()
    calls = []
    expect(await api.fetchWantlistIds()).toBe(null)
    expect(await api.addWant(5)).toBe(false)
    expect(await api.removeWant(5)).toBe(false)
    expect(calls).toEqual([])
  })

  it('reads, adds and removes without a token anywhere', async () => {
    signedIn()
    await api.checkSession()
    calls = []
    answers['GET /api/wantlist/ids'] = { body: { ids: [1, 2] } }
    answers['PUT /api/wantlist/5'] = {}
    answers['DELETE /api/wantlist/5'] = {}
    expect(await api.fetchWantlistIds()).toEqual([1, 2])
    expect(await api.addWant(5)).toBe(true)
    expect(await api.removeWant(5)).toBe(true)
    expect(calls.map(c => c.key)).toEqual(
      ['GET /api/wantlist/ids', 'PUT /api/wantlist/5', 'DELETE /api/wantlist/5'])
    expect(calls.every(c => c.options.credentials === 'same-origin')).toBe(true)
  })

  it('notices that the session has ended', async () => {
    signedIn()
    await api.checkSession()
    answers['PUT /api/wantlist/5'] = { status: 401 }
    expect(await api.addWant(5)).toBe(false)
    expect(api.isSignedIn()).toBe(false)
  })

  it('stays signed in when Discogs wants the account connected again', async () => {
    signedIn()
    await api.checkSession()
    answers['PUT /api/wantlist/5'] = { status: 409 }
    expect(await api.addWant(5)).toBe(false)
    expect(api.getSession()).toMatchObject({ user: DIGGER, reconnect: true })
    answers['POST /api/auth/logout'] = {}
    expect(await api.logout()).toBe(true)
    expect(api.getSession()).toMatchObject({ user: null, reconnect: false })
  })
})

describe('recommendations', () => {
  it('sends no name', async () => {
    answers['GET /api/recommendations/personal'] = { body: { recommendations: [{ id: 1 }] } }
    expect(await api.fetchPersonalRecommendations()).toEqual({ recommendations: [{ id: 1 }] })
    expect(calls[0].key).toBe('GET /api/recommendations/personal')
  })

  it('passes the status on', async () => {
    answers['GET /api/recommendations/personal'] = { status: 429 }
    await expect(api.fetchPersonalRecommendations()).rejects.toMatchObject({ status: 429 })
  })
})
