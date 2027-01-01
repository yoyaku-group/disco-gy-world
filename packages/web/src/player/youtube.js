import { create } from 'zustand'

/**
 * Nothing is loaded from YouTube or Google before the visitor presses Play (start()).
 *
 * Whoever does not want the videos says so once, on the privacy page. That answer stays on
 * the device: { choice: 'yes' | 'no', at: date, text: version of the question }. A no has
 * no end; a yes of more than six months is forgotten.
 */
const KEY = 'world-youtube-choice'
const TEXT = 1
const MONTHS = 6
const SCRIPT = 'https://www.youtube.com/iframe_api'
export const HOST = 'https://www.youtube-nocookie.com'
/** ms after which a video shows nothing but itself: until then our own picture stands over it. */
export const COVERED = 3600
/** The page has its own keys: the video comes without a second set. */
export const videoKeys = () => ({ playsinline: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, rel: 0, origin: window.location.origin })
export const SCRIPT_LIMIT = 10000

function remembered() {
  try {
    const { choice, at, text } = JSON.parse(localStorage.getItem(KEY))
    const until = new Date(at)
    until.setMonth(until.getMonth() + MONTHS)
    return text === TEXT && (choice === 'no' || (choice === 'yes' && until > new Date())) ? { choice, at } : null
  } catch {
    return null // nothing there, damaged, or no storage at all
  }
}

/** After a no, nothing of YouTube stays in the page. */
function unload() {
  document.querySelectorAll('script[src^="https://www.youtube.com/"]').forEach((s) => s.remove())
  window.YT = undefined
  return { YT: null }
}

const useYouTube = create((set, get) => ({
  answer: remembered(), // null: nothing said, nothing played yet
  question: false, // the answer can be changed, on the screen
  YT: null, // the player of YouTube, once loaded
  failed: 0, // counts the times its script did not arrive

  /** Inside a tap on Play, which is the request for the video. False when videos are switched off. */
  start: () => {
    if (!get().answer) set({ answer: { choice: 'yes' } }) // for this visit: nothing is written down
    return get().answer.choice === 'yes'
  },
  ask: () => set({ question: true }),
  close: () => set({ question: false }),

  choose: (choice) => {
    const at = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify({ choice, at, text: TEXT })) } catch { /* kept until the page closes */ }
    set({ answer: { choice, at }, question: false, ...(choice === 'no' && unload()) })
  },

  load: () => {
    const allowed = () => get().answer?.choice === 'yes'
    if (!allowed() || get().YT || document.querySelector(`script[src="${SCRIPT}"]`)) return
    const script = document.createElement('script')
    const giveUp = () => {
      clearTimeout(timer)
      if (get().YT || !script.isConnected) return
      script.remove() // the next video tries again
      set({ failed: get().failed + 1 })
    }
    const timer = setTimeout(giveUp, SCRIPT_LIMIT)
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer)
      if (allowed()) set({ YT: window.YT })
    }
    script.src = SCRIPT
    script.onerror = giveUp
    document.head.appendChild(script)
  },
}))

// The answer given in another tab counts here too.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return
  const answer = remembered()
  useYouTube.setState({ answer, ...(answer?.choice !== 'yes' && unload()) })
})

// The one player on screen, for the button of the dock and the question over it.
let screen = null
export const setVideoPlayer = (player) => { screen = player }
export const videoPlayer = () => screen

export default useYouTube
