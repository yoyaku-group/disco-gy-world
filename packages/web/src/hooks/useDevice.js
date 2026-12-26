// Owner: lot 1 (shell).
import { useSyncExternalStore } from 'react'

/** A phone stays a phone when it is turned: decided once, by the short side of its screen. */
export const phone = typeof window !== 'undefined'
  && !!window.matchMedia?.('(pointer: coarse)').matches
  && Math.min(window.screen.width, window.screen.height) < 820

const touch = () => !!window.matchMedia?.('(pointer: coarse)').matches

/** 'portrait' (and every size not named), 'sideways', 'small' or 'computer'. */
export function layoutOf(width, height) {
  if (height < 240 || (width > height && width < 560)) return 'small'
  if (width >= 1000) return 'computer'
  if (width > height && height <= 520) return 'sideways'
  return 'portrait'
}

const onResize = (changed) => {
  window.addEventListener('resize', changed)
  return () => window.removeEventListener('resize', changed)
}

/** { phone, layout, touch }; `layout` follows the window, `phone` does not. */
export default function useDevice() {
  const layout = useSyncExternalStore(onResize, () => layoutOf(window.innerWidth, window.innerHeight))
  return { phone, layout, touch: touch() }
}
