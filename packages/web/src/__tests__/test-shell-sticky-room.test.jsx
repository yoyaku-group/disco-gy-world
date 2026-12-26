// What has the focus stays clear of a bar that sticks, and only of one that covers it.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import useStickyRoom from '../hooks/useStickyRoom'

/** A screen that scrolls, 600 high, with a bar and a control at the heights given. */
function Screen({ bar, control, top }) {
  useStickyRoom(() => document.querySelector('[data-bar]'), top)
  const at = ([from, to]) => (node) => { if (node) node.getBoundingClientRect = () => ({ top: from, bottom: to }) }
  return (
    <div className="layer" style={{ overflowY: 'auto' }}>
      <div data-bar="" style={{ position: 'sticky' }} ref={at(bar)} />
      <button type="button" ref={at(control)}>Track</button>
    </div>
  )
}

/** How far the screen scrolls when the control takes the focus. */
const scrolled = (props) => {
  vi.stubGlobal('requestAnimationFrame', (run) => run())
  render(<Screen {...props} />)
  document.querySelector('button').focus()
  return document.querySelector('.layer').scrollTop
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('room for what has the focus', () => {
  it('scrolls a control from under a bar at the foot', () => {
    expect(scrolled({ bar: [540, 600], control: [560, 604] })).toBe(72)
  })

  it('leaves a control where it is once the bar has scrolled away above it', () => {
    expect(scrolled({ bar: [-120, -60], control: [200, 246] })).toBe(0)
  })

  it('does the same with a bar at the top', () => {
    expect(scrolled({ top: true, bar: [0, 60], control: [30, 74] })).toBe(-38)
    cleanup()
    expect(scrolled({ top: true, bar: [640, 700], control: [30, 74] })).toBe(0)
  })
})
