// What has the focus stays clear of a bar that sticks to the bottom or to the top. Done when the focus moves, not with scroll-padding: a browser that only
// scrolls a button of the bar into view would move the whole screen under the reader.
import { useLayoutEffect } from 'react'

const GAP = 8 // of paper between what has the focus and the bar

/** The element that scrolls what the bar stands in: the screen, or the sheet held sideways. */
function scrollerOf(node) {
  let at = node.parentElement
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement
  return at
}

/** `find` gives the bar, or nothing when the screen has none; `top`: it sticks to the top. */
export default function useStickyRoom(find, top = false) {
  useLayoutEffect(() => {
    const screen = find()?.closest('.layer')
    if (!screen) return
    const clear = ({ target }) => {
      requestAnimationFrame(() => { // after the browser's own move
        if (!target.isConnected || target !== document.activeElement) return
        // The bar and what scrolls as they are now: a place that was loading has another
        // bar by then, and a phone turned sideways scrolls the sheet, not the screen.
        const bar = find()
        if (!bar || bar.contains(target) || getComputedStyle(bar).position !== 'sticky') return
        const box = target.getBoundingClientRect()
        const over = bar.getBoundingClientRect()
        // A bar that has scrolled away with what it belongs to covers nothing.
        if (box.top >= over.bottom || box.bottom <= over.top) return
        const scroller = scrollerOf(bar)
        if (scroller) scroller.scrollTop += top ? box.top - over.bottom - GAP : box.bottom - over.top + GAP
      })
    }
    screen.addEventListener('focusin', clear)
    return () => screen.removeEventListener('focusin', clear)
  })
}
