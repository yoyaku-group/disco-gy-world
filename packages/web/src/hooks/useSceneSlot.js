// Owner: lot 4 (views3d).
import { useCallback, useEffect, useRef, useState } from 'react'

const WAIT = 3000 // the browser usually gives a context back within a second
const PERIOD = 300_000
const MAX_REBUILDS = 2
// A view must open even if the old scene never lets go. In frames, not in
// seconds: one long stall must not use up the wait.
const PATIENCE = 180

// One living 3D scene at a time. When the view changes, the old scene is
// unmounted first, and the new one mounts once the old WebGL context is really
// gone. Waiting a fixed number of frames is not enough on a busy phone.
//
// When the browser takes the context away (`state` = 'lost'): wait for it, then
// build the scene again from nothing. The third loss in five minutes stops ('off').
// `watch(canvas)` is called by each scene, and returns how to stop watching.
export default function useSceneSlot(viewMode) {
  const [slot, setSlot] = useState(viewMode)
  const [state, setState] = useState('ok')
  const losses = useRef([])
  const onScreen = useRef(null) // canvas of the scene that lives, or is leaving
  if (slot !== null && slot !== viewMode) setSlot(null)

  useEffect(() => {
    if (slot !== null || state === 'off') return
    let frames = 0
    const next = () => {
      const old = onScreen.current?.getContext('webgl2')
      if (old && !old.isContextLost() && ++frames < PATIENCE) {
        id = requestAnimationFrame(next)
        return
      }
      onScreen.current = null
      setSlot(viewMode)
      setState('ok')
    }
    let id = requestAnimationFrame(next)
    return () => cancelAnimationFrame(id)
  }, [slot, viewMode, state])

  const watch = useCallback((canvas) => {
    onScreen.current = canvas
    let timer
    const rebuild = () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', rebuild)
      setSlot(null)
    }
    const lost = (event) => {
      event.preventDefault() // without this the browser never gives it back
      const now = Date.now()
      losses.current = losses.current.filter((t) => now - t < PERIOD).concat(now)
      if (losses.current.length > MAX_REBUILDS) {
        setState('off')
        setSlot(null)
        return
      }
      setState('lost')
      timer = setTimeout(() => {
        if (document.hidden) document.addEventListener('visibilitychange', rebuild, { once: true })
        else rebuild()
      }, WAIT)
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', rebuild)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', rebuild)
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', rebuild)
    }
  }, [])

  return { slot: slot === viewMode ? slot : null, state, watch }
}
