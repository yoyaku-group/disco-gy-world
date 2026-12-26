// Back, Forward and a reload find the screen as it was left:
// its scroll, the sideways scroll of its strips, and the control that had been used.
import { useEffect } from 'react'
import useStore from '../stores/useStore'

const STRIP = '[data-strip]'
const PATIENCE = 6000 // lists arrive after their screen
const nameOf = (el) => (el.getAttribute('data-key') || el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 80)
const alike = (tag, name) => [...document.querySelectorAll(tag)].filter((el) => nameOf(el) === name)

const inPlace = (el) => el.closest('[data-part="Stop"]')
/** The record on the sheet as it is drawn: the store hears of a new row a little later. */
const inFront = (el) => inPlace(el)?.querySelector('[data-part="RecordSheet"]')?.dataset.sku

/** A control, in words that find it again in a screen drawn anew. In a place, with its record. */
export function describe(el) {
  const tag = el.tagName.toLowerCase()
  const name = nameOf(el)
  return { tag, name, i: Math.max(alike(tag, name).indexOf(el), 0), sku: inFront(el) }
}

/** That control, or the title of the place when another record stands there now: Buy is not the same Buy. */
export function find({ tag, name, i, sku }) {
  const el = alike(tag, name)[i] ?? null
  return el && sku && inPlace(el) && inFront(el) !== sku ? inPlace(el).querySelector('h1') : el
}

const scrolls = (el) => !!el && el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== 'visible'

/** What scrolls the screen: the layer, the sheet beside the sleeve, or the document. */
const scroller = () => {
  const layer = document.querySelector('.app-content .layer')
  return [layer, layer?.querySelector('.sheet')].find(scrolls) ?? document.scrollingElement
}

const stripKey = (el) => el.dataset.strip

function now() {
  // A strip that is not there yet keeps its place.
  const strips = { ...useStore.getState().strips }
  for (const el of document.querySelectorAll(STRIP)) {
    if (el.scrollLeft) strips[stripKey(el)] = Math.round(el.scrollLeft)
    else delete strips[stripKey(el)]
  }
  return { y: Math.round(scroller()?.scrollTop ?? 0), strips }
}

/** After Back or a reload the browser rings what gets the focus. A finger needs no ring, a key does. */
function quietly(el) {
  if (window.matchMedia?.('(pointer: coarse)').matches) {
    el.dataset.quiet = ''
    const over = () => {
      delete el.dataset.quiet
      el.removeEventListener('blur', over)
      window.removeEventListener('keydown', over, true)
    }
    el.addEventListener('blur', over)
    window.addEventListener('keydown', over, true)
  }
  el.focus({ preventScroll: true })
}

/** Put back what `state` holds, as far as the screen is there; true once it all is. */
function putBack({ y, strips, focus }, done) {
  if (y && !done.y) {
    const el = scroller()
    if (el) el.scrollTop = y
    done.y = !!el && Math.abs(el.scrollTop - y) < 2
  }
  for (const [key, x] of Object.entries(strips ?? {})) {
    const el = [...document.querySelectorAll(STRIP)].find((strip) => stripKey(strip) === key)
    if (el && !done[key]) {
      el.scrollLeft = x
      done[key] = Math.abs(el.scrollLeft - x) < 2
    }
  }
  if (focus && !done.focus) {
    const el = find(focus)
    if (el) {
      quietly(el)
      done.focus = true
    }
  }
  return (!y || done.y) && (!focus || done.focus) && Object.keys(strips ?? {}).every((key) => done[key])
}

export default function useKeepPlace() {
  const restored = useStore((s) => s.restored)

  useEffect(() => {
    const save = (focus) => {
      const { y, strips } = now()
      const state = useStore.getState()
      const same = state.y === y && JSON.stringify(state.strips) === JSON.stringify(strips)
      if (focus) state.remember({ y, strips, focus })
      else if (!same) state.remember({ y, strips })
    }
    const pressed = (event) => {
      const control = event.target.closest?.('button, a, [role=button]')
      if (control) save(describe(control))
    }
    let timer
    const scrolled = () => {
      clearTimeout(timer)
      timer = setTimeout(save, 200)
    }
    // Before the control acts: the entry that is left keeps the control.
    // Enter on the map opens a place as a tap does: Back comes back to the map.
    const entered = (event) => {
      if (event.key === 'Enter' && event.target.matches?.('[role=application]')) save(describe(event.target))
    }
    document.addEventListener('click', pressed, true)
    document.addEventListener('keydown', entered, true)
    document.addEventListener('scroll', scrolled, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('click', pressed, true)
      document.removeEventListener('keydown', entered, true)
      document.removeEventListener('scroll', scrolled, true)
    }
  }, [])

  useEffect(() => {
    if (!restored) return
    const wanted = (({ y, strips, focus }) => ({ y, strips, focus }))(useStore.getState())
    const done = {}
    const watcher = new MutationObserver(() => { if (putBack(wanted, done)) stop() })
    const stop = () => {
      watcher.disconnect()
      clearTimeout(timer)
      for (const kind of ['pointerdown', 'wheel', 'keydown']) window.removeEventListener(kind, stop)
    }
    const timer = setTimeout(stop, PATIENCE)
    // The visitor who moves keeps where they are.
    for (const kind of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(kind, stop, { passive: true })
    if (putBack(wanted, done)) stop()
    else watcher.observe(document.querySelector('.app'), { childList: true, subtree: true })
    return stop
  }, [restored])
}
