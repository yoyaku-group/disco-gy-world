import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/shopApi', () => ({ shopApi: { record: vi.fn(), tracks: vi.fn(), live: vi.fn() } }))

const record = (sku, more = {}) => ({ id: Number(sku.slice(1)), sku, title: `Title ${sku}`, artists: ['Someone'], ...more })
const excerpts = (sku, ...names) => names.map((name) => ({ title: name, url: `https://audio.test/${sku}-${name}.mp3`, duration: 60 }))
const answer = (data) => Promise.resolve({ outcome: 'answer', data })
const [A, B, C, D] = ['r1', 'r2', 'r3', 'r4'].map((sku) => record(sku))
const ROW = [A, B, C, D]

let player, engine, shopApi, notes, store, shop
let played // the addresses asked to play, in order
let hold // what play() does next: null, or the name of the error it is refused with
const state = () => player.getState()
const settle = () => vi.advanceTimersByTimeAsync(0)
const element = () => engine.audio()
const emit = (type) => element().dispatchEvent(new Event(type))
/** The sound really advances. */
const advance = (seconds = 1) => { element().clock += seconds; emit('timeupdate') }
const media = window.HTMLMediaElement.prototype

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  localStorage.clear()
  played = []
  hold = null
  // jsdom plays nothing: an element that says what it was told to do.
  Object.defineProperty(media, 'paused', { configurable: true, get() { return this.stopped ?? true } })
  Object.defineProperty(media, 'currentTime', { configurable: true, get() { return this.clock ?? 0 }, set(v) { this.clock = v } })
  vi.spyOn(media, 'play').mockImplementation(function () {
    if (this.src.startsWith('data:')) return Promise.resolve()
    if (hold) {
      const error = Object.assign(new Error(hold), { name: hold })
      hold = null
      return Promise.reject(error)
    }
    this.stopped = false
    // A new address starts at zero; the same one goes on where it was.
    if (this.playing !== this.src) Object.assign(this, { playing: this.src, clock: 0 })
    played.push(this.src)
    return Promise.resolve()
  })
  vi.spyOn(media, 'pause').mockImplementation(function () { this.stopped = true })
  vi.spyOn(media, 'load').mockImplementation(function () { Object.assign(this, { stopped: true, clock: 0, playing: null }) })
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in this test'))))

  ;({ shopApi } = await import('../lib/shopApi'))
  shopApi.tracks.mockReset().mockImplementation((sku) => answer({ sku, tracks: excerpts(sku, 'A1', 'B1') }))
  shopApi.record.mockReset().mockImplementation((sku) => answer({ record: record(sku) }))
  engine = await import('../player/audio')
  player = (await import('../stores/usePlayerStore')).default
  notes = (await import('../lib/announce')).useNote
  store = (await import('../stores/useStore')).default
  shop = (await import('../stores/useShopStore')).default
  shop.setState({ checking: null, notice: null })
})

afterEach(() => {
  state().quit()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete media.paused
  delete media.currentTime
})

async function start(more) {
  state().play(A, 0, ROW)
  await settle()
  more?.()
}

describe('the button tells the truth', () => {
  it('says playing only when the time advances', async () => {
    await start()
    expect(state().status).toBe('loading')
    emit('playing')
    expect(state().status).toBe('loading')
    advance()
    expect(state().status).toBe('playing')
  })

  it('says loading again when the sound waits', async () => {
    await start(advance)
    emit('waiting')
    expect(state().status).toBe('loading')
  })

  it('says blocked when the browser holds the sound back, and a tap tries again', async () => {
    hold = 'NotAllowedError'
    await start()
    expect(state().status).toBe('blocked')
    state().toggle()
    advance()
    expect(state().status).toBe('playing')
  })

  it('says paused when a call or another application takes the sound', async () => {
    await start(advance)
    element().pause()
    emit('pause')
    expect(state().status).toBe('paused')
    state().toggle()
    advance()
    expect(state().status).toBe('playing')
  })
})

describe('one sound at a time', () => {
  it('plays every record in the same element', async () => {
    await start(advance)
    const first = element()
    state().play(C, 0, ROW)
    await settle()
    expect(element()).toBe(first)
    expect(first.src).toBe('https://audio.test/r3-A1.mp3')
  })

  it('does not start twice the excerpt that already plays', async () => {
    await start(advance)
    state().play(A, 0, ROW)
    await settle()
    expect(played).toHaveLength(1)
  })

  it('drops an excerpt that arrives after another record was asked', async () => {
    let late
    shopApi.tracks.mockImplementationOnce(() => new Promise((done) => { late = done }))
    state().play(A, 0, ROW)
    state().play(B, 0, ROW)
    await settle()
    late({ outcome: 'answer', data: { tracks: excerpts('r1', 'A1') } })
    await settle()
    expect(state().current.sku).toBe('r2')
    expect(element().src).toBe('https://audio.test/r2-A1.mp3')
  })

  it('stops, and keeps nothing to resume, when the player is closed', async () => {
    await start(advance)
    state().quit()
    expect(element().getAttribute('src')).toBeNull()
    expect(element().paused).toBe(true)
    expect(state()).toMatchObject({ current: null, record: null, status: 'off' })
  })
})

describe('an opening that waits for its list', () => {
  it('stays silent once the visitor has paused or closed the player', async () => {
    await start(advance)
    for (const stop of [() => state().toggle(), () => state().quit()]) {
      store.setState({ sound: true }) // a place was tapped, its records are not there yet
      stop()
      expect(store.getState().sound).toBe(false)
    }
  })

  it('still sounds when the excerpt that played ends by itself', async () => {
    await start(advance)
    store.setState({ sound: true })
    emit('ended')
    await settle()
    expect(store.getState().sound).toBe(true)
  })
})

describe('an excerpt that fails moves on', () => {
  it('says so and plays the next track', async () => {
    await start()
    emit('error')
    await settle()
    expect(notes.getState().note.text).toBe('That excerpt did not play. Next one.')
    expect(state().current).toEqual({ sku: 'r1', k: 1 })
  })

  it('gives up on one that never starts', async () => {
    await start()
    await vi.advanceTimersByTimeAsync(engine.GIVE_UP_AFTER + engine.CHECK_EVERY)
    expect(state().current).toEqual({ sku: 'r1', k: 1 })
  })

  it('stops trying after three in a row', async () => {
    await start()
    for (let i = 0; i < 5; i += 1) { emit('error'); await settle() }
    expect(played).toHaveLength(3)
    expect(state().status).not.toBe('playing')
    expect(notes.getState().note.text).toBe('That excerpt did not play.') // nothing follows: the visitor is told
  })

  it('does not skip while the device is offline', async () => {
    await start(advance)
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    emit('error')
    await settle()
    expect(notes.getState().note.text).toBe('You are offline. The map and your basket stay here.')
    expect(state()).toMatchObject({ current: { sku: 'r1', k: 0 }, status: 'failed' })
    expect(played).toHaveLength(1)
  })

  it('never takes a silent shop for a record without excerpt', async () => {
    shopApi.tracks.mockImplementation(() => Promise.resolve({ outcome: 'silent', reason: 'server' }))
    await state().prepare('r1')
    expect(state().tracks.r1.status).toBe('failed')
    shopApi.tracks.mockImplementation(() => answer({ tracks: excerpts('r1', 'A1') }))
    await state().prepare('r1')
    expect(state().tracks.r1.status).toBe('ok')
  })

  it('knows a record without excerpt', async () => {
    shopApi.tracks.mockImplementation(() => Promise.resolve({ outcome: 'refused', status: 404 }))
    await state().prepare('r1')
    expect(state().tracks.r1.status).toBe('none')
  })
})

describe('at the end of an excerpt', () => {
  const end = async () => { emit('ended'); await settle() }

  it('plays the next track, then stops', async () => {
    await start(advance)
    await end()
    expect(state().current).toEqual({ sku: 'r1', k: 1 })
    advance()
    await end()
    expect(state()).toMatchObject({ current: { sku: 'r1', k: 0 }, status: 'paused' })
    expect(played).toHaveLength(2)
  })

  it('goes to the next record with "Walk on by itself"', async () => {
    state().setAuto(true)
    await start(advance)
    await end()
    advance()
    await end()
    expect(state().current).toEqual({ sku: 'r2', k: 0 })
  })

  it('does not change the record while a purchase is under way', async () => {
    state().setAuto(true)
    shop.setState({ checking: 1 })
    await start(advance)
    await end()
    advance()
    await end()
    expect(state()).toMatchObject({ current: { sku: 'r1' }, status: 'paused' })
  })
})

describe('a record without an excerpt in the row', () => {
  const NONE = Promise.resolve({ outcome: 'refused', status: 404 })
  /** The shop has no excerpt of these, and only its answer says so. */
  const silent = (...skus) => shopApi.tracks.mockImplementation((sku) => (
    skus.includes(sku) ? NONE : answer({ sku, tracks: excerpts(sku, 'A1') })))
  const open = (id = 'house', skus = ['r1', 'r2', 'r3', 'r4']) => store.setState({
    stop: { kind: 'genre', id, title: id, skus, tracks: null, sel: false }, index: 0, sku: skus[0], page: null,
  })
  const step = async (d) => { store.getState().step(d); await settle() }
  const front = () => store.getState().stop.skus[store.getState().index]

  it.each([
    ['known by the shop', () => [A, record('r2', { has_audio: false }), record('r3', { has_audio: false }), D]],
    ['found out on the way', () => { silent('r2', 'r3'); return ROW }],
  ])('is shown in silence, and Next goes on with the sound: %s', async (_, row) => {
    open()
    state().play(A, 0, row()); await settle(); advance()
    await step(1)
    expect([front(), state().status, state().current]).toEqual(['r2', 'off', null])
    await step(1)
    expect([front(), state().status]).toEqual(['r3', 'off'])
    await step(1); advance()
    expect(state()).toMatchObject({ current: { sku: 'r4' }, status: 'playing' })
    await step(-1)
    await step(-1)
    await step(-1); advance()
    expect(state()).toMatchObject({ current: { sku: 'r1' }, status: 'playing' })
  })

  it('starts nothing by itself once the visitor has gone elsewhere', async () => {
    silent('r2')
    for (const leave of [
      () => { store.getState().openPage({ name: 'search' }); store.getState().openPage({ name: 'kept' }); store.setState({ page: null }) },
      () => { open('techno', ['r5', 'r6']); open() },
      () => state().quit(),
    ]) {
      open()
      state().play(A, 0, ROW); await settle(); advance()
      await step(1)
      leave()
      store.setState({ index: 1, sku: 'r2' })
      played = []
      await step(1)
      expect([front(), state().status, played]).toEqual(['r3', 'off', []])
    }
  })

  it('is passed over when a place is opened to be heard', async () => {
    silent('r1', 'r2')
    open()
    state().play(A, 0, ROW); await settle(); advance()
    expect(state()).toMatchObject({ current: { sku: 'r3' }, status: 'playing' })
    expect(front()).toBe('r3')
  })

  it.each([
    ['the lock screen and the strip', () => state().next(), 'r4'],
    ['Previous there', () => state().previous(), 'r1'],
    ['"Walk on by itself"', () => { state().setAuto(true); emit('ended') }, 'r4'],
  ])('is passed over by %s', async (_, go, sku) => {
    silent('r2')
    open()
    store.setState({ index: 2, sku: 'r3' })
    state().play(C, 0, ROW); await settle(); advance()
    state().tracks.r2 = undefined // nobody has asked yet
    silent('r2', 'r5')
    if (sku === 'r4') {
      open('house', ['r1', 'r2', 'r3', 'r5', 'r4'])
      store.setState({ index: 2, sku: 'r3' })
      player.setState({ list: [A, B, C, record('r5'), D], tracks: { ...state().tracks, r5: undefined } })
    }
    go(); await settle(); await settle(); advance()
    expect(state()).toMatchObject({ current: { sku }, status: 'playing' })
    expect(front()).toBe(sku)
  })

  it.each([
    ['under way', { checking: 1 }],
    ['just answered', { notice: { sku: 'r1', text: 'Sold out' } }],
  ])('is not left by itself with a purchase %s', async (_, purchase) => {
    let say
    const late = new Promise((done) => { say = done })
    shopApi.tracks.mockImplementation((sku) => (sku === 'r1' ? late : answer({ sku, tracks: excerpts(sku, 'A1') })))
    open()
    state().play(A, 0, ROW); await settle()
    shop.setState(purchase)
    say({ outcome: 'refused', status: 404 }); await settle(); await settle()
    expect([front(), state().status, state().tracks.r1.status, played]).toEqual(['r1', 'off', 'none', []])
  })

  it('stays in front when its own button was pressed', async () => {
    silent('r1')
    open()
    state().play(A); await settle()
    expect([front(), state().status, played]).toEqual(['r1', 'off', []])
    state().playSku('r1'); await settle()
    expect([front(), state().status, played]).toEqual(['r1', 'off', []])
  })
})

describe('the heart', () => {
  const kept = () => JSON.parse(localStorage.getItem('world-kept')).map((k) => k.sku)

  it('keeps on the device and calls nobody', () => {
    state().keep({ ...A, price: { amount_minor: 1 }, state: 'buy' })
    expect(kept()).toEqual(['r1'])
    expect(Object.keys(JSON.parse(localStorage.getItem('world-kept'))[0])).toEqual(['id', 'sku', 'title', 'artists'])
    expect(notes.getState().note).toMatchObject({ text: 'Kept on this device. Find it in the Menu.', label: 'See kept records' })
    state().keep(B)
    expect(notes.getState().note.text).toBe('Kept')
    state().keep(A)
    expect(notes.getState().note.text).toBe('Removed')
    expect(kept()).toEqual(['r2'])
    expect(fetch).not.toHaveBeenCalled()
    expect(shopApi.record).not.toHaveBeenCalled()
  })

  it('loses nothing that another tab kept', () => {
    localStorage.setItem('world-kept', JSON.stringify([{ id: 9, sku: 'r9', title: 'Kept there', artists: ['Someone'] }]))
    state().keep(A)
    expect(kept()).toEqual(['r1', 'r9'])
  })

  it('counts a damaged list as empty', () => {
    localStorage.setItem('world-kept', '{"sku"')
    state().keep(A)
    expect(kept()).toEqual(['r1'])
  })
})

describe('a video', () => {
  const track = { artist: 'Someone', title: 'A song', video: 'abcdefghijk' }
  const scripts = () => [...document.querySelectorAll('script[src*="youtube"]')]

  it('plays at the first tap, and not at all once videos are switched off', () => {
    expect(scripts()).toEqual([])
    state().playVideo(track)
    expect(state()).toMatchObject({ video: track, youtube: 'yes' })
    state().choose('no')
    state().playVideo(track)
    expect(state()).toMatchObject({ video: null, youtube: 'no' })
    expect(scripts()).toEqual([])
  })

  it('stops the excerpt before it shows', async () => {
    await start(advance)
    state().choose('yes')
    state().playVideo(track)
    expect(element().paused).toBe(true)
    expect(state()).toMatchObject({ current: null, video: track, status: 'loading' })
    scripts().forEach((s) => s.remove())
  })

  it('is left, and paused, when the visitor moves on', async () => {
    store.setState({ stop: { kind: 'genre', id: 'x', title: 'X', skus: [], tracks: [track], sel: true }, index: 0, page: null })
    state().choose('yes')
    state().playVideo(track)
    state().videoState('playing')
    store.setState({ page: { name: 'search' } })
    expect(state()).toMatchObject({ video: null, status: 'off' })
    scripts().forEach((s) => s.remove())
  })

  describe('what the reviews found', () => {
    it('plays again after the last excerpt has ended', async () => {
      state().play(A, 0, ROW); await settle(); advance()
      emit('ended'); await settle(); advance()
      emit('ended'); await settle()
      expect(state()).toMatchObject({ current: { sku: 'r1', k: 0 }, status: 'paused' })
      played = []
      state().toggle(); await settle(); advance()
      expect(played).toEqual(['https://audio.test/r1-A1.mp3'])
      expect(state().status).toBe('playing')
    })

    it('plays after a pause that came before the address', async () => {
      let late
      shopApi.tracks.mockImplementationOnce(() => new Promise((done) => { late = done }))
      state().play(A, 0, ROW)
      state().toggle()
      expect(state().status).toBe('paused')
      late({ outcome: 'answer', data: { tracks: excerpts('r1', 'A1') } })
      await settle()
      expect(played).toEqual([])
      state().toggle(); await settle()
      expect(played).toEqual(['https://audio.test/r1-A1.mp3'])
    })

    it('passes over a record that has left the shop, and says so', async () => {
      const row = [A, { sku: 'r2' }, C]
      shopApi.record.mockImplementation((sku) => (sku === 'r2'
        ? Promise.resolve({ outcome: 'refused', status: 404 }) : answer({ record: record(sku) })))
      state().playSku('r1'); await settle()
      state().play(A, 0, row); await settle(); advance()
      state().next(); await settle(); advance()
      expect(state()).toMatchObject({ current: { sku: 'r3' }, status: 'playing' })
      expect(notes.getState().note.text).toBe('That record is no longer in the shop.')
    })

    it('leaves by itself the place of a record that has left the shop, but not during a purchase', async () => {
      const front = () => store.getState().stop.skus[store.getState().index]
      for (const [purchase, stands] of [[{}, 'r3'], [{ checking: 1 }, 'r2']]) {
        let say
        player.setState({ tracks: {} })
        shop.setState({ checking: 0, notice: null })
        shopApi.record.mockImplementation(() => new Promise((done) => { say = done }))
        store.setState({ stop: { kind: 'genre', id: 'house', title: 'House', skus: ['r1', 'r2', 'r3'], tracks: null, sel: false }, index: 0, sku: 'r1', page: null })
        state().play(A, 0, [A, { sku: 'r2' }, C]); await settle(); advance()
        state().setAuto(true)
        emit('ended'); await settle(); advance() // its second track
        emit('ended'); await settle()
        expect(front()).toBe('r2')
        shop.setState(purchase)
        say({ outcome: 'refused', status: 404 }); await settle(); await settle()
        expect(front()).toBe(stands)
        state().quit()
      }
    })

    it('goes on with what plays while the next record cannot be had, and ends it in truth', async () => {
      shopApi.record.mockResolvedValue({ outcome: 'silent', reason: 'server' })
      state().play(A, 0, [A, { sku: 'r2' }]); await settle(); advance()
      state().next(); await settle()
      advance()
      expect(state()).toMatchObject({ current: { sku: 'r1' }, status: 'playing', time: 2 })
      emit('ended'); await settle(); advance() // its second track
      emit('ended'); await settle()
      expect(state().status).toBe('paused')
    })

    it('has the records that its place loads later', async () => {
      store.setState({ stop: { kind: 'genre', id: 'house', title: 'House', skus: ['r1', 'r2'], tracks: null, sel: false }, index: 1, page: null })
      state().play(B, 0, [A, B]); await settle(); advance()
      expect(state().hasNext()).toBe(false)
      store.getState().setRow(['r1', 'r2', 'r3', 'r4'])
      expect(state().list.map((r) => r.sku)).toEqual(['r1', 'r2', 'r3', 'r4'])
      expect(state().hasNext()).toBe(true)
    })

    it('leaves a note its whole time after another one with the same words', async () => {
      state().keep(A)
      await vi.advanceTimersByTimeAsync(7000)
      state().keep(B)
      await vi.advanceTimersByTimeAsync(1900)
      state().keep(C)
      await vi.advanceTimersByTimeAsync(1900)
      expect(notes.getState().note?.text).toBe('Kept')
      await vi.advanceTimersByTimeAsync(200)
      expect(notes.getState().note).toBe(null)
    })

    it('keeps and takes out records where the browser stores nothing', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
      state().keep(A)
      state().keep(B)
      expect(state().kept.map((k) => k.sku)).toEqual(['r2', 'r1'])
      state().keep(A)
      expect(state().kept.map((k) => k.sku)).toEqual(['r2'])
    })
  })
})

it('radio keeps its own queue across tracks and removes disliked records immediately', async () => {
  await start(advance)
  player.setState({ radioList: ROW })
  state().skipRadio(B.sku)
  expect(state().list).toEqual([A, C, D])
  state().play(A, 1)
  await settle()
  expect(state().list).toBe(state().radioList)
  state().skipRadio(A.sku)
  await settle()
  expect(state().current.sku).toBe(C.sku)
  state().skipRadio(A.sku)
  expect(state().current.sku).toBe(C.sku)
})
