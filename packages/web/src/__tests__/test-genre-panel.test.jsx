import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

// The files the app downloads, not a hand-made sample.
const readData = (name) => JSON.parse(readFileSync(`public/data/${name}`, 'utf-8'))
const world = readData('world.json')
const preview = readData('releases_preview.json')
const techno = world.genres.find(g => g.slug === 'detroittechno') // has both lists
const classics = world.tracks.detroittechno
const ambient = world.genres.find(g => g.slug === 'ambient')

let GenrePanel, useStore, download

beforeEach(async () => {
  // The panel keeps the Discogs list once it has it: start each test without it.
  vi.resetModules()
  ;({ default: GenrePanel } = await import('../components/GenrePanel'))
  ;({ default: useStore } = await import('../stores/useStore'))
  useStore.getState().setGenres(world.genres)
  useStore.getState().setReleases(world.tracks)

  // The list is a large file. Each test decides when it arrives.
  download = {}
  const pending = new Promise((resolve, reject) => { Object.assign(download, { resolve, reject }) })
  vi.stubGlobal('fetch', vi.fn(url => url === '/data/releases_preview.json' ? pending : new Promise(() => {})))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const nowPlaying = () => useStore.getState().currentTrack?.title
const openGenre = (genre) => act(() => useStore.getState().setActiveGenre(genre))
const listArrives = () => act(async () => { download.resolve({ json: async () => preview }) })
const press = (name) => fireEvent.click(screen.getByRole('button', { name }))
const discogsList = () => screen.queryByRole('list', { name: 'Discogs releases' })

describe('GenrePanel, records that start by themselves', () => {
  it('starts the classics at once, then the Discogs list when it arrives', async () => {
    render(<GenrePanel />)
    openGenre(techno)
    expect(nowPlaying()).toBe(classics[0].title)

    await listArrives()
    expect(discogsList()).toBeInTheDocument()
    const { playerQueue, playing } = useStore.getState()
    expect(playerQueue[0].discogsId).toBeTruthy()
    expect(nowPlaying()).toBe(playerQueue[0].title)
    expect(playing).toBe(true)
  })

  it.each([
    ['another record', /^Play Model 500 — Electric Entourage/, 'Electric Entourage'],
    ['the record already playing', /^Now playing: A Number Of Names/, 'Sharevari (Instrumental)'],
  ])('leaves %s that the visitor pressed before the list arrived', async (_, row, title) => {
    render(<GenrePanel />)
    openGenre(techno)
    press(row)

    await listArrives()
    expect(discogsList()).toBeInTheDocument()
    expect(nowPlaying()).toBe(title)
    expect(useStore.getState().playerQueue).toBe(classics)
  })

  it('leaves the pressed record when the list cannot be downloaded', async () => {
    render(<GenrePanel />)
    openGenre(techno)
    press(/^Play Model 500 — Electric Entourage/)

    await act(async () => { download.reject(new TypeError('Failed to fetch')) })
    expect(discogsList()).not.toBeInTheDocument()
    expect(nowPlaying()).toBe('Electric Entourage')
  })

  it('leaves the silence of a visitor who closed the player', async () => {
    render(<GenrePanel />)
    openGenre(techno)
    act(() => useStore.getState().setCurrentTrack(null))

    await listArrives()
    expect(nowPlaying()).toBeUndefined()
  })

  it('leaves a record that opened its genre, as a pasted link does', async () => {
    render(<GenrePanel />)
    act(() => {
      useStore.getState().setActiveGenre(techno)
      useStore.getState().setCurrentTrack(classics[2])
    })
    expect(nowPlaying()).toBe('Electric Entourage')

    await listArrives()
    expect(nowPlaying()).toBe('Electric Entourage')
  })

  it('starts nothing for a genre that was closed before its list arrived', async () => {
    render(<GenrePanel />)
    openGenre(techno)
    openGenre(null)

    await listArrives()
    expect(nowPlaying()).toBe(classics[0].title)
  })

  it('starts the records of each genre opened after that, but only once', async () => {
    const { unmount } = render(<GenrePanel />)
    openGenre(techno)
    press(/^Play Model 500 — Electric Entourage/)
    await listArrives()

    openGenre(ambient)
    const started = useStore.getState().currentTrack
    expect(started.genre).toBe('Ambient')
    expect(started.discogsId).toBeTruthy()

    // The Earth and Planet views unmount the panel: the same genre is still open
    // when the visitor comes back, and the music goes on.
    unmount()
    render(<GenrePanel />)
    expect(discogsList()).toBeInTheDocument()
    expect(useStore.getState().currentTrack).toBe(started)
  })
})
