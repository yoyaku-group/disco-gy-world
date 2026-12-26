import { create } from 'zustand'

/**
 * Nothing is loaded from YouTube or Google before the visitor said yes.
 *
 * The answer stays on the device: { choice: 'yes' | 'no', at: date, text: version
 * of the question }. After six months, or for another question, we ask again.
 */
const KEY = 'world-youtube-choice'
const TEXT = 1
const MONTHS = 6
const SCRIPT = 'https://www.youtube.com/iframe_api'
export const HOST = 'https://www.youtube-nocookie.com'
export const SCRIPT_LIMIT = 10000

function remembered() {
  try {
    const { choice, at, text } = JSON.parse(localStorage.getItem(KEY))
    const until = new Date(at)
    until.setMonth(until.getMonth() + MONTHS)
    return ['yes', 'no'].includes(choice) && text === TEXT && until > new Date() ? { choice, at } : null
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
  answer: remembered(), // null: not asked yet
  question: null, // on the screen: 'video' (play this one?) or 'choice' (change the answer)
  YT: null, // the player of YouTube, once loaded
  failed: 0, // counts the times its script did not arrive

  ask: (question) => set({ question }),
  close: () => set({ question: null }),

  choose: (choice) => {
    const at = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify({ choice, at, text: TEXT })) } catch { /* kept until the page closes */ }
    set({ answer: { choice, at }, question: null, ...(choice === 'no' && unload()) })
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
