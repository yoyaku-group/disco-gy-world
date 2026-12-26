// The notes on the map about the 3D world.
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { clearNote, note } from '../lib/announce'
import Note from '../shell/Note'
import SceneNote from '../shell/SceneNote'
import useSceneStore from '../stores/useSceneStore'
import useStore from '../stores/useStore'

const STOPPED = 'The 3D world stopped on this device.'
const show = () => render(<><Note /><SceneNote map /></>)
const notes = (words) => screen.queryAllByText(words, { exact: false, selector: 'p' })

afterEach(() => {
  act(() => {
    clearNote()
    useSceneStore.setState({ status: 'loading', firstFrame: false })
    useStore.setState({ mapError: false })
  })
})

describe('the note of the 3D world', () => {
  it('says a stop as an alert with a new start, even over another note', () => {
    show()
    act(() => {
      note('Link copied')
      useSceneStore.setState({ status: 'stopped' })
    })
    expect(notes(STOPPED)).toHaveLength(1)
    expect(document.querySelector('.note[role="alert"], .notes [role="alert"]')).toBeTruthy()
    act(() => screen.getByRole('button', { name: 'Start it again' }).click())
    expect(useSceneStore.getState().status).toBe('loading')
  })

  it('says aloud that the world is coming back', () => {
    show()
    act(() => useSceneStore.setState({ status: 'lost', firstFrame: true }))
    expect(notes('The 3D world is coming back…')).toHaveLength(1)
    expect(document.body.querySelector('.sr[role="status"]').textContent).toContain('The 3D world is coming back…')
  })

  it('gives way to another note while the world is being drawn', () => {
    show()
    expect(notes('Drawing the world…')).toHaveLength(1)
    act(() => note('Link copied'))
    expect(notes('Drawing the world…')).toHaveLength(0)
    expect(notes('Link copied')).toHaveLength(1)
  })

  it('does not announce a drawing when the map did not load', () => {
    show()
    act(() => useStore.setState({ mapError: true }))
    expect(notes('Drawing the world…')).toHaveLength(0)
  })
})
