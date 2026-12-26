// Owner: lot 1 (shell). The keys of DESIGN.md section 7. Single characters can be
// turned off (world-keys, "Use these keys"); Escape, arrows and Space always work.
// The focused map moves and opens with its own keys (lot 4).
import { useEffect } from 'react'
import useStore from '../stores/useStore'
import useSceneStore from '../stores/useSceneStore'
import usePlayerStore from '../stores/usePlayerStore'
import { openSearch, takeMeAnywhere } from './actions'

const KEY = 'world-keys'
const VIEWS = ['genres', 'earth', 'planet']

export function keysOn() {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}

export function setKeys(on) {
  try {
    if (on) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, 'off')
  } catch { /* no storage: the keys stay on */ }
}

const typing = (target) => !!target.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable=true]')
const pressable = (target) => !!target.closest?.('button, a, input, summary, [role=button]')

function play() {
  const button = document.querySelector('[data-part="Stop"] [data-part="PlayButton"]')
  if (button) button.click()
  else if (usePlayerStore.getState().current) usePlayerStore.getState().toggle()
}

export function onKey(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
  if (document.querySelector('dialog[open]')) return
  const { target, key } = event
  const state = useStore.getState()
  if (key === 'Escape') {
    if (typing(target) && target.value) return // the field empties itself first
    if (state.stop || state.page) state.back()
    return
  }
  if (typing(target)) return
  if (key === ' ') {
    if (pressable(target)) return
    event.preventDefault()
    play()
    return
  }
  if ((key === 'ArrowLeft' || key === 'ArrowRight') && state.stop && !state.page) {
    event.preventDefault()
    const next = document.querySelector(`[data-part="StopNav"] [data-key="${key === 'ArrowLeft' ? 'previous' : 'next'}"]`)
    next?.click()
    return
  }
  if (!keysOn()) return
  const run = {
    '/': openSearch,
    '?': () => state.openPage({ name: 'keys' }),
    1: () => state.setView('genres'),
    2: () => state.setView('earth'),
    3: () => state.setView('planet'),
    g: () => state.setView(VIEWS[(VIEWS.indexOf(state.view) + 1) % VIEWS.length]),
    r: takeMeAnywhere,
    '+': () => useSceneStore.getState().zoomBy(1.4),
    '=': () => useSceneStore.getState().zoomBy(1.4),
    '-': () => useSceneStore.getState().zoomBy(1 / 1.4),
  }[key.length === 1 ? key.toLowerCase() : key]
  if (run) {
    event.preventDefault()
    run()
  }
}

export default function useKeys() {
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
