// One scene at a time, the way back from a lost context, the route
// drawn ahead, and the year.
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import useSceneSlot from '../hooks/useSceneSlot'
import { plannedRoute } from '../lib/mapStage'
import { releaseRenderer } from '../lib/releaseRenderer'
import Timeline from '../components/Timeline'
import useStore from '../stores/useStore'
import * as data from './fixtures'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))

// A canvas whose context says whether it has been let go.
function fakeCanvas() {
  const canvas = document.createElement('canvas')
  const context = { lost: false, isContextLost: () => context.lost }
  canvas.getContext = () => context
  return { canvas, context }
}

const lose = (canvas) => act(() => { canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })) })

describe('useSceneSlot', () => {
  it('mounts the next scene once the context of the last one is gone', async () => {
    const hook = renderHook(({ view }) => useSceneSlot(view), { initialProps: { view: 'genres' } })
    const { canvas, context } = fakeCanvas()
    let unwatch
    act(() => { unwatch = hook.result.current.watch(canvas) })
    unwatch()
    hook.rerender({ view: 'earth' })
    expect(hook.result.current.slot).toBeNull()
    await wait(200)
    expect(hook.result.current.slot).toBeNull()
    context.lost = true
    await wait(100)
    expect(hook.result.current.slot).toBe('earth')
  })

  it('builds the scene again twice, then leaves it to the visitor', async () => {
    const hook = renderHook(() => useSceneSlot('genres'))
    for (let loss = 1; loss <= 2; loss++) {
      const { canvas, context } = fakeCanvas()
      let unwatch
      act(() => { unwatch = hook.result.current.watch(canvas) })
      context.lost = true
      lose(canvas)
      expect(hook.result.current.state).toBe('lost')
      await wait(3100)
      unwatch()
      await wait(50)
      expect(hook.result.current).toMatchObject({ state: 'ok', slot: 'genres' })
    }
    const { canvas, context } = fakeCanvas()
    act(() => { hook.result.current.watch(canvas) })
    context.lost = true
    lose(canvas)
    await wait(10_000)
    expect(hook.result.current).toMatchObject({ state: 'off', slot: null })
  })

  it('comes back at once when the browser gives the context back', async () => {
    const hook = renderHook(() => useSceneSlot('genres'))
    const { canvas, context } = fakeCanvas()
    let unwatch
    act(() => { unwatch = hook.result.current.watch(canvas) })
    context.lost = true
    lose(canvas)
    act(() => { canvas.dispatchEvent(new Event('webglcontextrestored')) })
    await wait(50)
    unwatch()
    expect(hook.result.current).toMatchObject({ state: 'ok', slot: 'genres' })
  })
})

describe('releaseRenderer', () => {
  it('takes the picture away at once, and the context once the tap has its answer', async () => {
    const domElement = document.body.appendChild(document.createElement('canvas'))
    const renderer = { domElement, dispose: vi.fn(), forceContextLoss: vi.fn() }
    releaseRenderer(renderer)
    expect(domElement.isConnected).toBe(false)
    expect(renderer.forceContextLoss).not.toHaveBeenCalled()
    await wait(50)
    expect(renderer.forceContextLoss).toHaveBeenCalledOnce()
    expect(domElement.width).toBe(0)
  })
})

describe('plannedRoute', () => {
  const { details, map } = data
  const [walk] = details.walks
  const stops = walk.stops.map((s) => s.genre)
  const nothing = { stop: null, walk: null, trail: [], details }
  const counts = Object.fromEntries(map.genres.map((g) => [g.slug, 1]))

  it('shows the first walk to somebody who has been nowhere', () => {
    expect(plannedRoute(nothing, counts)).toEqual(stops.slice(0, 4))
    expect(plannedRoute({ ...nothing, trail: [{ kind: 'genre', id: stops[0] }] }, counts)).toEqual([])
    expect(plannedRoute({ ...nothing, details: null }, counts)).toEqual([])
  })

  it('shows the stops ahead of a walk, and the next place otherwise', () => {
    const stop = { kind: 'genre', id: stops[1] }
    expect(plannedRoute({ ...nothing, stop, walk: { id: walk.id, i: 1 } }, counts)).toEqual(stops.slice(1, 5))
    useStore.setState({ map, details, cities: data.cities, walk: null })
    const route = plannedRoute({ ...nothing, stop }, counts)
    expect(route[0]).toBe(stop.id)
    expect(route).toHaveLength(2)
    expect(plannedRoute({ ...nothing, stop: { kind: 'city', id: 'portamber' } }, counts)).toEqual([])
  })
})

describe('Timeline', () => {
  const years = data.map.genres.map((g) => g.year)
  const [first, last] = [Math.min(...years), Math.max(...years)]
  const start = (more) => useStore.setState({ map: data.map, view: 'genres', stop: null, page: null, year: null, ...more })

  it('writes the year of the slider, and no year at its end', async () => {
    start()
    render(<Timeline layout="computer" />)
    const slider = screen.getByRole('slider')
    expect(slider.value).toBe(String(last))
    // At its end the slider shows the whole map: no year of the past stands there.
    expect(slider.closest('label').textContent).toBe('The map today')
    fireEvent.change(slider, { target: { value: String(first + 1) } })
    expect(useStore.getState().year).toBe(first + 1)
    expect(slider.closest('label').textContent).toBe(`The map in ${first + 1}`)
    // Several steps of the thumb in a short time are written once more, at the last of them.
    fireEvent.change(slider, { target: { value: String(first + 2) } })
    fireEvent.change(slider, { target: { value: String(first + 3) } })
    expect(useStore.getState().year).toBe(first + 1)
    await wait(400)
    expect(useStore.getState().year).toBe(first + 3)
    await wait(400)
    fireEvent.change(slider, { target: { value: String(last) } })
    expect(useStore.getState().year).toBeNull()
  })

  it('says the year of a shared address on a phone, with the way back', () => {
    start({ year: first + 1 })
    render(<Timeline layout="portrait" />)
    expect(screen.getByText(`The map in ${first + 1}`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all years' }))
    expect(useStore.getState().year).toBeNull()
    expect(screen.queryByText(/The map in/)).toBeNull()
  })

  it('is not there on a phone without a year, on the other maps and over a place', () => {
    start()
    expect(render(<Timeline layout="portrait" />).container.textContent).toBe('')
    start({ year: first, view: 'planet' })
    expect(render(<Timeline layout="computer" />).container.textContent).toBe('')
    start({ year: first, stop: { kind: 'genre', id: 'meadow' } })
    expect(render(<Timeline layout="computer" />).container.textContent).toBe('')
  })
})
