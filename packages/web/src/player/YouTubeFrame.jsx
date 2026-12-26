// Owner: lot 3 (player). The one visible YouTube player (480x270 on a computer).
// Props: track (with `video`). States: loading, playing, paused, gone. Nothing is
// asked to Google before "Allow" (player/youtube.js).
import { useEffect, useRef } from 'react'
import useYouTube, { HOST, setVideoPlayer } from './youtube'
import usePlayerStore from '../stores/usePlayerStore'
import { isCovered, reveal } from './cover'

const STATES = { 0: 'paused', 1: 'playing', 2: 'paused', 3: 'loading' }
const BLOCKED_AFTER = 4000
export default function YouTubeFrame({ track }) {
  const allowed = useYouTube((s) => s.answer?.choice === 'yes')
  const YT = useYouTube((s) => s.YT)
  const frame = useRef(null)
  const id = track.video

  // load() does nothing without a yes.
  useEffect(() => { useYouTube.getState().load() }, [allowed])

  useEffect(() => {
    if (!allowed || !YT) return
    const box = frame.current
    const slot = document.createElement('div') // YouTube replaces it: React must not own it
    box.appendChild(slot)
    let waiting
    const say = (status) => usePlayerStore.getState().videoState(status)
    const player = new YT.Player(slot, {
      host: HOST,
      videoId: id,
      width: '100%',
      height: '100%',
      playerVars: { controls: 1, playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        // The visitor asked for this video. A phone may still want a tap inside the player.
        onReady: ({ target }) => {
          const iframe = target.getIframe?.()
          if (iframe) iframe.title = 'YouTube player'
          reveal(box)
          target.playVideo()
          waiting = setTimeout(() => {
            if (usePlayerStore.getState().status === 'loading') say('blocked')
          }, BLOCKED_AFTER)
        },
        onStateChange: ({ data }) => { if (STATES[data]) say(STATES[data]) },
        onError: () => usePlayerStore.getState().videoGone(id),
      },
    })
    setVideoPlayer(player)

    // Hidden, covered or left: paused.
    const look = () => {
      const { status } = usePlayerStore.getState()
      if ((status === 'playing' || status === 'loading') && (document.hidden || isCovered(box))) player.pauseVideo?.()
    }
    const timer = setInterval(look, 500)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('scroll', look, { capture: true, passive: true })
    window.addEventListener('resize', look)
    return () => {
      clearTimeout(waiting)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('scroll', look, { capture: true })
      window.removeEventListener('resize', look)
      setVideoPlayer(null)
      try { player.destroy?.() } catch { /* already gone with its script */ }
      box.replaceChildren()
    }
  }, [allowed, YT, id])

  return <div ref={frame} className="youtube-frame" data-part="YouTubeFrame" data-video={id} />
}
