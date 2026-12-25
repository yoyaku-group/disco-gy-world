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

  ask: (question) => set({ question }),
  close: () => set({ question: null }),

  choose: (choice) => {
    const at = new Date().toISOString()
    try { localStorage.setItem(KEY, JSON.stringify({ choice, at, text: TEXT })) } catch { /* kept until the page closes */ }
    set({ answer: { choice, at }, question: null, ...(choice === 'no' && unload()) })
  },

  load: () => {
    const allowed = () => get().answer?.choice === 'yes'
    if (!allowed() || document.querySelector(`script[src="${SCRIPT}"]`)) return
    window.onYouTubeIframeAPIReady = () => { if (allowed()) set({ YT: window.YT }) }
    const script = document.createElement('script')
    script.src = SCRIPT
    script.onerror = () => script.remove() // the next video tries again
    document.head.appendChild(script)
  },
}))

// The answer given in another tab counts here too.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return
  const answer = remembered()
  useYouTube.setState({ answer, ...(answer?.choice !== 'yes' && unload()) })
})

export default useYouTube
