// Owner: lot 1 (shell). The focus never falls on nothing in an open place (DESIGN.md
// section 7): a button of the dock or the heart that is drawn anew takes it back, also
// in the place Next went on to; anything else that leaves gives it to the name of the
// place.
import { useLayoutEffect, useRef } from 'react'

const DOCK = ['[data-key="next"]', '[data-key="previous"]', '[data-part="PlayButton"]', '.buy', '.add']
const HEART = '[data-part="KeepButton"]'

/** The selector that finds a control again once it is drawn anew. */
function samePlace(node) {
  if (node.closest('.dock')) {
    const own = DOCK.find((selector) => node.matches(selector))
    return own && `.dock ${own}`
  }
  return node.matches(HEART) ? HEART : null
}

let carried = null // from the place left by Next, to the one it went on to

export default function useHeldFocus() {
  const ref = useRef(null)
  const node = useRef(null)
  const arrived = useRef(false) // the focus came along from another place

  useLayoutEffect(() => {
    const root = ref.current
    const again = carried && root.querySelector(carried)
    if (again) {
      arrived.current = true
      again.focus({ preventScroll: true })
    }
    carried = null
    return () => {
      const active = document.activeElement
      carried = root.contains(active) ? samePlace(active) : null
      queueMicrotask(() => { carried = null }) // only the place that opens at once takes it
    }
  }, [])

  useLayoutEffect(() => {
    const last = node.current
    // Gone, or on a card that is now set aside (inert), where nothing can be reached.
    if (!last || (last.isConnected && !last.closest('[inert]'))) return
    node.current = null
    const active = document.activeElement
    if (active && active !== document.body && active !== last) return
    const selector = samePlace(last)
    const next = (selector && ref.current.querySelector(selector)) || ref.current.querySelector('h1')
    next?.focus({ preventScroll: true })
  })

  return {
    ref,
    arrived,
    onFocus: (event) => { node.current = event.target },
    onBlur: (event) => {
      const left = event.target
      if (event.relatedTarget) return
      // Left for nowhere by the visitor, not drawn anew: nothing to give back later.
      queueMicrotask(() => { if (left.isConnected && document.activeElement === document.body) node.current = null })
    },
  }
}
