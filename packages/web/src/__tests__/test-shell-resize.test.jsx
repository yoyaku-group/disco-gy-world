// Owner: lot 1 (shell). Sizes are read after the browser has reported them.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import useFreeArea from '../shell/useFreeArea'

describe('a size report', () => {
  let report
  let frames

  beforeEach(() => {
    frames = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(run) { report = run }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('requestAnimationFrame', (run) => frames.push(run))
    vi.stubGlobal('cancelAnimationFrame', (id) => { frames[id - 1] = null })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('is read on the next frame, never while the browser is reporting', () => {
    const bar = document.body.appendChild(document.createElement('footer'))
    bar.dataset.covers = 'bottom'
    let height = 50
    bar.getBoundingClientRect = () => ({ width: 100, height, top: window.innerHeight - height, bottom: window.innerHeight, left: 0, right: 100 })
    const { result } = renderHook(() => useFreeArea())
    expect(result.current.bottom).toBe(50)
    height = 80
    act(() => report())
    act(() => report())
    expect(result.current.bottom).toBe(50)
    act(() => frames.filter(Boolean).forEach((run) => run()))
    expect(result.current.bottom).toBe(80)
    expect(frames.filter(Boolean)).toHaveLength(1)
  })

  it('is watched through that one helper everywhere on the site', () => {
    const sources = import.meta.glob(['../**/*.{js,jsx}', '!../__tests__/**', '!../lib/afterResize.js'], { query: '?raw', import: 'default', eager: true })
    expect(Object.keys(sources).length).toBeGreaterThan(30)
    expect(Object.keys(sources).filter((file) => sources[file].includes('new ResizeObserver'))).toEqual([])
  })
})
