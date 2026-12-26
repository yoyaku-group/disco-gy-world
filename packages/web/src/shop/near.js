// True once an element has stood near the screen for a moment: one that only passes by in
// a quick scroll asks nothing. With `again`, the
// function is called each time it does (the end of a long list), and once more when
// `mark` changes while it is near: the list has grown and its end is still in sight.
import { useEffect, useRef, useState } from 'react'

const STAYS = 150 // ms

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
      call.current?.()
      if (!call.current) watcher.disconnect()
    }
    const watcher = new IntersectionObserver((entries) => {
      clearTimeout(timer)
      if (entries.at(-1).isIntersecting) timer = setTimeout(arrived, STAYS)
    }, { rootMargin: '300px' })
    watcher.observe(ref.current)
    return () => { clearTimeout(timer); watcher.disconnect() }
  }, [again !== undefined, mark]) // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, near]
}
