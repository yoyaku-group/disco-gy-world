import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

// jsdom has no WebGL: replace the drawing layer only, the component is real.
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal()),
  WebGLRenderer: class {
    domElement = document.createElement('canvas')
    setSize() {}
    setPixelRatio() {}
    setClearColor() {}
    dispose() {}
  },
}))
vi.mock('../components/GlobeBloom', () => ({
  setupBloom: () => ({ composer: { render() {} }, resize() {}, cleanup() {} }),
}))

const { default: GenrePlanet } = await import('../components/GenrePlanet')
const { default: useStore } = await import('../stores/useStore')

// The files the app downloads at start, not a hand-made sample.
const readData = (name) => JSON.parse(readFileSync(`public/data/${name}`, 'utf-8'))
const world = readData('world.json')
const { territories } = readData('genre_planet.json')
const playableTracks = (slug) => world.tracks[slug].filter(t => t.youtube)

const selectTerritory = (t) => act(() => useStore.getState().setActivePlanetTerritory(t))

beforeEach(() => {
  // The planet mesh is not needed here: leave its download pending.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  useStore.setState({ activePlanetTerritory: null, playerQueue: [], currentTrack: null, playing: false })
  useStore.getState().setReleases(world.tracks)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GenrePlanet territory choice', () => {
  it('opens the panel and plays the tracks of the chosen genre', () => {
    const territory = territories.find(t => playableTracks(t.slug).length > 1)
    const expected = playableTracks(territory.slug)
    render(<GenrePlanet />)

    selectTerritory(territory)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(territory.name)

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Play ${expected.length} tracks`) }))
    expect(useStore.getState().playerQueue).toEqual(expected)
    expect(useStore.getState().playing).toBe(true)
  })

  it('opens a genre without playable tracks, with no play button', () => {
    const territory = territories.find(t => playableTracks(t.slug).length === 0)
    render(<GenrePlanet />)

    selectTerritory(territory)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(territory.name)
    expect(screen.queryByRole('button', { name: /Play/ })).not.toBeInTheDocument()
  })

  it('finds the tracks of every territory by its slug', () => {
    const missing = territories.filter(t => !Array.isArray(world.tracks[t.slug]))
    expect(missing).toEqual([])
  })

  it('opens a territory before the tracks are loaded', () => {
    useStore.setState(useStore.getInitialState())
    render(<GenrePlanet />)
    selectTerritory(territories[0])
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(territories[0].name)
  })
})
