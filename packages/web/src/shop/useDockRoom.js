// Room for the dock at the foot of a sheet, for a record and for a track of the selection.
import { useLayoutEffect, useState } from 'react'
import afterResize from '../lib/afterResize'

const SMALLEST = 104 // px: the sleeve gives way to a long title as far as this

/**
 * The dock sticks to the bottom only where the whole title and the artist line stand
 * above it: under a long title the sleeve is smaller, so that Next stays where it is
 * from one record to the next. Where even that is not enough the dock stands in the page.
 */
export default function useDockRoom(sheet) {
  const [tall, setTall] = useState(false)
  useLayoutEffect(() => {
    const root = sheet.current
    const dock = root.querySelector(':scope > .dock')
    const scroller = root.closest('.layer')
    if (!dock || !scroller) return
    const row = scroller.querySelector('.stop-row')
    const measure = () => {
      const by = root.querySelector(':scope > .by, :scope > .selection-artist')
      if (!by || !scroller.clientHeight) return
      scroller.style.removeProperty('--sleeve')
      // Where it is laid out, not where it is drawn: the sheet rises into view when it
      // opens, and a box still moving would read lower than it stands.
      const top = root.offsetTop - (root.offsetParent === scroller ? 0 : scroller.offsetTop)
      const low = top + root.scrollTop + by.getBoundingClientRect().bottom - root.getBoundingClientRect().top
      const over = Math.ceil(low - (scroller.clientHeight - dock.offsetHeight))
      const sleeve = scroller.querySelector('[data-front] .sleeve')?.offsetWidth ?? 0
      const above = !!row && row.offsetTop + row.offsetHeight <= root.offsetTop + 16 // not beside, as on a phone held sideways
      const gives = over > 0 && above && sleeve - over >= SMALLEST
      if (gives) scroller.style.setProperty('--sleeve', `${sleeve - over}px`)
      setTall(over > 0 && !gives)
    }
    measure()
    window.addEventListener('resize', measure)
    const unwatch = typeof ResizeObserver === 'undefined' ? null : afterResize([dock, scroller], measure)
    return () => {
      window.removeEventListener('resize', measure)
      unwatch?.()
      scroller.style.removeProperty('--sleeve')
    }
  })
  return tall
}
