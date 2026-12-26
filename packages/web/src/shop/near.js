// True once an element has come near the screen; with `again`, the
// function is called each time it does (the end of a long list), and once more when
// `mark` changes while it is near: the list has grown and its end is still in sight.
import { useEffect, useRef, useState } from 'react'

export function useNear(again, mark) {
  const ref = useRef(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const call = useRef(again)
  useEffect(() => { call.current = again })
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !ref.current) return
    const watcher = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      setNear(true)
      call.current?.()
      if (!call.current) watcher.disconnect()
    }, { rootMargin: '300px' })
    watcher.observe(ref.current)
    return () => watcher.disconnect()
  }, [again !== undefined, mark]) // eslint-disable-line react-hooks/exhaustive-deps
  return [ref, near]
}
