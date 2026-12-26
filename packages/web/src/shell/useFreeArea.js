// Owner: lot 1 (shell). Pixels of the map covered on each side by what carries
// data-covers="top|right|bottom|left": the camera centres in what is left.
import { useLayoutEffect, useState } from 'react'
import afterResize from '../lib/afterResize'

const NOTHING = { top: 0, right: 0, bottom: 0, left: 0 }

function covered() {
  const next = { ...NOTHING }
  for (const element of document.querySelectorAll('[data-covers]')) {
    const box = element.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const side = element.dataset.covers
    const px = side === 'top' ? box.bottom : side === 'bottom' ? window.innerHeight - box.top
      : side === 'left' ? box.right : window.innerWidth - box.left
    next[side] = Math.max(next[side], Math.round(px))
  }
  return next
}

export default function useFreeArea(...changes) {
  const [free, setFree] = useState(NOTHING)
  useLayoutEffect(() => {
    if (!window.ResizeObserver) return
    const measure = () => {
      const next = covered()
      setFree((now) => (Object.keys(next).every((k) => next[k] === now[k]) ? now : next))
    }
    const unwatch = afterResize([document.body, ...document.querySelectorAll('[data-covers]')], measure)
    measure()
    // A screen that slides in is measured again once it stands.
    document.addEventListener('animationend', measure)
    return () => {
      unwatch()
      document.removeEventListener('animationend', measure)
    }
  }, changes) // eslint-disable-line react-hooks/exhaustive-deps
  return free
}
