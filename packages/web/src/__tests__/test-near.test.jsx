import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Rows from '../shop/Rows'
import { useNear } from '../shop/near'
import { record } from './fixtures'

let watchers

class Watcher {
  constructor(call, options) { Object.assign(this, { call, options }); watchers.push(this) }
  observe(element) { this.element = element }
  disconnect() { this.over = true }
  /** The element has come near what scrolls, or has left it. */
  see(isIntersecting) { this.call([{ isIntersecting }]) }
}

beforeEach(() => {
  watchers = []
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', Watcher)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const page = (children) => <div style={{ overflowY: 'auto' }} data-testid="page"><section>{children}</section></div>

describe('the end of a long list', () => {
  const rows = [record(1), record(2)]

  it('is reached well before it is on the screen, counted from the page that scrolls', () => {
    const more = vi.fn()
    const { getByTestId } = render(page(<Rows list={{ records: rows, next: 'c', more }} />))
    const [end] = watchers
    expect(end.options).toEqual({ root: getByTestId('page'), rootMargin: '1500px' })
    end.see(true)
    expect(more).not.toHaveBeenCalled()
    vi.advanceTimersByTime(150)
    expect(more).toHaveBeenCalledTimes(1)
  })

  it('asks again for a page that was lost, as long as it stays near', () => {
    const more = vi.fn()
    render(page(<Rows list={{ records: rows, next: 'c', more }} />))
    watchers[0].see(true)
    vi.advanceTimersByTime(150)
    expect(more).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(15_000)
    expect(more).toHaveBeenCalledTimes(3) // after 5 s, then after 10
    watchers[0].see(false)
    vi.advanceTimersByTime(60_000)
    expect(more).toHaveBeenCalledTimes(3)
  })

  it('asks a shop that does not answer once a minute at most, and at once when the end comes back', () => {
    const more = vi.fn()
    render(page(<Rows list={{ records: rows, next: 'c', more }} />))
    watchers[0].see(true)
    vi.advanceTimersByTime(150 + 75_000)
    expect(more).toHaveBeenCalledTimes(5) // at once, then 5, 15, 35 and 75 s later
    vi.advanceTimersByTime(180_000)
    expect(more).toHaveBeenCalledTimes(8)
    watchers[0].see(false)
    watchers[0].see(true)
    vi.advanceTimersByTime(150)
    expect(more).toHaveBeenCalledTimes(9)
    vi.advanceTimersByTime(5000)
    expect(more).toHaveBeenCalledTimes(10)
  })

  it('asks for the next page at once when the list has grown and its end is still near', () => {
    const more = vi.fn()
    const { rerender } = render(page(<Rows list={{ records: rows, next: 'c', more }} />))
    watchers[0].see(true)
    vi.advanceTimersByTime(150)
    rerender(page(<Rows list={{ records: [...rows, record(3)], next: 'd', more }} />))
    expect(watchers[0].over).toBe(true)
    watchers[1].see(true)
    vi.advanceTimersByTime(150)
    expect(more).toHaveBeenCalledTimes(2)
    rerender(page(<Rows list={{ records: [...rows, record(3), record(4)], next: null, more }} />))
    vi.advanceTimersByTime(60_000)
    expect(more).toHaveBeenCalledTimes(2)
  })

  it('asks nothing when it only passes by', () => {
    const more = vi.fn()
    render(page(<Rows list={{ records: rows, next: 'c', more }} />))
    watchers[0].see(true)
    vi.advanceTimersByTime(100)
    watchers[0].see(false)
    vi.advanceTimersByTime(1000)
    expect(more).not.toHaveBeenCalled()
  })
})

it('a strip loads a little before it is on the screen, and is not watched any more', () => {
  const Strip = () => {
    const [ref, near] = useNear()
    return <p ref={ref}>{near ? 'here' : 'not yet'}</p>
  }
  const { container, getByTestId } = render(page(<Strip />))
  expect(watchers[0].options).toEqual({ root: getByTestId('page'), rootMargin: '300px' })
  expect(container).toHaveTextContent('not yet')
  watchers[0].see(true)
  vi.advanceTimersByTime(150)
  expect(watchers[0].over).toBe(true)
})
