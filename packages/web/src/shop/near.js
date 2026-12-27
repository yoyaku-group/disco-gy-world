// True once an element has stood near the screen for a moment: one that only passes by in
// a quick scroll asks nothing. With `again` (the end of a long list), the function is called
// each time it does, once more when `mark` changes while it is near (the list has grown), and
// from time to time while nothing changes: a page may have been lost on its way.
import { useEffect, useRef, useState } from 'react'

const STAYS = 150 // ms
const LOST = 5000
const NEAR = 300 // px
// The end of a list: a thumb that goes down fast finds more records there, not what the
// page says after them.
const AHEAD = 1500

/** What scrolls around this element: a margin counts from there, not from the screen. */
function scroller(element) {
  let e = element.parentElement
  while (e && !/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement
  return e
}

export function useNear(again, mark) {
  const ref = useRef(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const call = useRef(again)
  useEffect(() => { call.current = again })
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !ref.current) return
    let timer
    const arrived = () => {
      setNear(true)
      if (!call.current) return watcher.disconnect()
      call.current()
      timer = setTimeout(arrived, LOST)
    }
    const watcher = new IntersectionObserver((entries) => {
      clearTimeout(timer)
      if (entries.at(-1).isIntersecting) timer = setTimeout(arrived, STAYS)
    }, { root: scroller(ref.current), rootMargin: `${call.current ? AHEAD : NEAR}px` })
    watcher.observe(ref.current)
    return () => { clearTimeout(timer); watcher.disconnect() }
  }, [again !== undefined, mark]) // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, near]
}
