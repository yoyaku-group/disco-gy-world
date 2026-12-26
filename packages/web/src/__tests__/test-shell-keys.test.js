// Owner: lot 1 (shell). The keys, and the switch that turns the single characters off.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onKey, setKeys } from '../shell/useKeys'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'

const press = (key, target = document.body, more = {}) => onKey({ key, target, preventDefault() {}, ...more })

beforeEach(() => {
  localStorage.clear()
  useStore.setState({ view: 'genres', stop: null, page: null })
})

describe('keys', () => {
  it('chooses the views with 1, 2, 3 and G', () => {
    press('2')
    expect(useStore.getState().view).toBe('earth')
    press('g')
    expect(useStore.getState().view).toBe('planet')
    press('G')
    expect(useStore.getState().view).toBe('genres')
  })

  it('leaves characters typed in a field, and keys held with a modifier', () => {
    const input = document.body.appendChild(document.createElement('input'))
    press('2', input)
    press('2', document.body, { ctrlKey: true })
    expect(useStore.getState().view).toBe('genres')
    input.remove()
  })

  it('can be turned off, Escape still works', () => {
    setKeys(false)
    press('2')
    press('?')
    expect(useStore.getState()).toMatchObject({ view: 'genres', page: null })
    useStore.getState().openPage({ name: 'menu' })
    press('Escape')
    expect(useStore.getState().nav.mode).toBe('back')
    setKeys(true)
    press('?')
    expect(useStore.getState().page?.name).toBe('keys')
  })

  it('leaves Space to the button that has the focus, and plays from anywhere else', () => {
    const toggle = vi.fn()
    usePlayerStore.setState({ current: { sku: 'ZZT001', k: 0 }, toggle })
    const button = document.body.appendChild(document.createElement('button'))
    const icon = button.appendChild(document.createElement('span'))
    const kept = vi.fn()
    press(' ', icon, { preventDefault: kept })
    expect(toggle).not.toHaveBeenCalled()
    expect(kept).not.toHaveBeenCalled() // the browser presses the button, and only that
    press(' ')
    expect(toggle).toHaveBeenCalledTimes(1)
    button.remove()
    usePlayerStore.setState({ current: null })
  })
})
