// Owner: lot 3 (player). The one <audio> of the visit. It reports what really
// happens: "playing" only when the time advances, "blocked" when the browser holds
// the sound back, "paused" when the phone or another application takes it.

// A silent file of a hundredth of a second, played inside a tap: Safari then lets
// the same element speak when the address of the excerpt arrives.
const SILENCE = 'data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA=='

export const CHECK_EVERY = 500
export const HELD_AFTER = 1500 // no progress for this long: "Loading…"
export const GIVE_UP_AFTER = 20000 // and for this long: the excerpt did not play

let element = null
let unlocked = false
let wanted = null // the address of the excerpt that should be heard
let on = null // { state(status), time(seconds, length), ended(), failed() }
let watch = null
let seen = 0 // the last time heard
let moved = 0 // when it last advanced
let attempt = 0

const ours = () => wanted !== null && element.getAttribute('src') === wanted

function unwatch() {
  clearInterval(watch)
  watch = null
}

function progressed() {
  const now = element.currentTime
  if (now === seen || now <= 0 || element.seeking || element.paused) return false
  seen = now
  moved = Date.now()
  return true
}

function fail() {
  if (wanted === null) return
  const told = on
  stop()
  told.failed()
}

function guard() {
  unwatch()
  moved = Date.now()
  watch = setInterval(() => {
    if (!ours() || element.paused) return
    if (progressed()) return on.state('playing')
    const still = Date.now() - moved
    if (still > GIVE_UP_AFTER) fail()
    else if (still > HELD_AFTER) on.state('loading')
  }, CHECK_EVERY)
}

export function audio() {
  if (element) return element
  element = new Audio()
  element.preload = 'auto'
  element.addEventListener('playing', () => { unlocked = true })
  element.addEventListener('timeupdate', () => {
    if (!ours()) return
    if (progressed()) on.state('playing')
    on.time(element.currentTime, element.duration)
  })
  element.addEventListener('waiting', () => { if (ours() && !element.paused) on.state('loading') })
  // Resumed from the lock screen or the headphones.
  element.addEventListener('play', () => {
    if (!ours()) return
    guard()
    on.state('loading')
  })
  // A call, another application, the headphones pulled out, the lock screen.
  element.addEventListener('pause', () => {
    if (!ours() || !element.paused || element.ended) return
    unwatch()
    on.state('paused')
  })
  element.addEventListener('ended', () => {
    if (!ours()) return
    unwatch()
    on.ended()
  })
  element.addEventListener('error', () => { if (ours()) fail() })
  return element
}

function sound() {
  const mine = ++attempt
  guard()
  element.play()?.catch((error) => {
    if (mine !== attempt || !ours() || error?.name === 'AbortError') return
    if (error?.name !== 'NotAllowedError') return fail()
    unwatch()
    on.state('blocked')
  })
}

/** Call inside a tap, before an address has to be fetched. */
export function unlock() {
  const player = audio()
  // An element that has spoken once may speak again; one that speaks is left alone.
  if (unlocked || (wanted !== null && !player.paused)) return
  player.src = SILENCE
  player.play()?.then(() => { unlocked = true }, () => {})
}

/** Play the excerpt at `url` and say what happens to `listener`. */
export function start(url, listener) {
  audio()
  on = listener
  wanted = url
  seen = 0
  element.src = url
  sound()
}

/** Go on where it was paused; again from the tap after "Tap to play". */
export function resume(listener) {
  if (wanted === null) return false
  on = listener
  if (element.getAttribute('src') !== wanted) {
    seen = 0
    element.src = wanted
  }
  sound()
  return true
}

export function pause() {
  attempt += 1
  unwatch()
  element?.pause()
}

/** Silence, and nothing left to resume. */
export function stop() {
  attempt += 1
  unwatch()
  if (wanted === null) return
  wanted = null
  element.pause()
  element.removeAttribute('src')
  element.load()
}
