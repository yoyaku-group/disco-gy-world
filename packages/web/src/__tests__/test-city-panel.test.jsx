import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import CityPanel from '../components/CityPanel'
import useStore from '../stores/useStore'

// The files the app downloads at start, not a hand-made sample.
const readData = (name) => JSON.parse(readFileSync(`public/data/${name}`, 'utf-8'))
const world = readData('world.json')
const { cities } = readData('cities.json')
const cityNamed = (name) => cities.find(c => c.name === name)

const selectCity = (city) => act(() => useStore.getState().setSelectedCity(city))

beforeEach(() => {
  useStore.setState({
    selectedCity: null,
    currentTrack: null,
    playing: false,
    playerQueue: [],
    playerIndex: 0,
  })
  useStore.getState().setReleases(world.tracks)
})

describe('CityPanel', () => {
  it('goes from no city to a city, to another one, and back to none', () => {
    const { container } = render(<CityPanel />)
    expect(container).toBeEmptyDOMElement()

    selectCity(cityNamed('Berlin'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Berlin')

    selectCity(cityNamed('Detroit'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Detroit')

    selectCity(null)
    expect(container).toBeEmptyDOMElement()
  })

  it('opens a city with a long track list and queues its first 50 tracks', () => {
    render(<CityPanel />)
    selectCity(cityNamed('Dubai')) // the longest list: more than 100 tracks
    expect(screen.getByRole('button', { name: /Play Dubai — \d{3} tracks/ })).toBeInTheDocument()
    expect(useStore.getState().playerQueue).toHaveLength(50)
  })

  it('queues playable tracks for a new city, and not again for the same one', () => {
    render(<CityPanel />)
    selectCity(cityNamed('Berlin'))
    const queue = useStore.getState().playerQueue
    expect(queue.length).toBeGreaterThan(0)
    expect(queue.length).toBeLessThanOrEqual(50)
    expect(queue.every(t => t.youtube)).toBe(true)

    act(() => useStore.getState().setCurrentTrack(queue[1]))
    selectCity({ ...cityNamed('Berlin') })
    expect(useStore.getState().currentTrack).toBe(queue[1])

    selectCity(cityNamed('Detroit'))
    expect(useStore.getState().playerQueue).not.toBe(queue)
    expect(useStore.getState().playerIndex).toBe(0)
  })
})
