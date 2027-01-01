// The one visible YouTube player (480x270 on a computer).
// Props: track (with `video`). States: loading, playing, paused, blocked, gone. Nothing is
// asked to Google before the first tap (player/youtube.js).
// It has our key and our picture: the video shows without the keys of its host.
import { useEffect, useRef, useState } from 'react'
import useYouTube, { COVERED, HOST, setVideoPlayer, videoKeys } from './youtube'
import { t, useLanguage } from '../lib/words'
import { PauseIcon, PlayIcon } from './icons'
import usePlayerStore from '../stores/usePlayerStore'
import { isCovered, reveal } from './cover'

const STATES = { 0: 'paused', 1: 'playing', 2: 'paused', 3: 'loading' }
const BLOCKED_AFTER = 4000
export default function YouTubeFrame({ track }) {
  useLanguage()
  const status = usePlayerStore((s) => s.status)
  const holder = useRef(null)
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
    const inside = holder.current
    inside.appendChild(slot)
    let waiting
    const say = (status) => usePlayerStore.getState().videoState(status)
    const player = new YT.Player(slot, {
      host: HOST,
      videoId: id,
      width: '100%',
      height: '100%',
      playerVars: videoKeys(),
      events: {
        // The visitor asked for this video. A phone may still want a tap inside the player.
        onReady: ({ target }) => {
          const iframe = target.getIframe?.()
          if (iframe) { iframe.title = t('Video of the record'); iframe.tabIndex = -1 }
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
      inside.replaceChildren()
    }
  }, [allowed, YT, id])

  const [clear, setClear] = useState(false)
  if (clear && status !== 'playing') setClear(false)
  useEffect(() => {
    if (status !== 'playing') return
    const timer = setTimeout(() => setClear(true), COVERED)
    return () => clearTimeout(timer)
  }, [status, id])
  const playing = status === 'playing'

  return (
    <div ref={frame} className="youtube-frame" data-part="YouTubeFrame" data-video={id} data-state={status} data-clear={clear ? '' : undefined}>
      <div ref={holder} />
      <button
        type="button"
        className="frame-key"
        aria-label={t(playing ? 'Pause the video' : 'Play the video')}
        onClick={(event) => { event.stopPropagation(); usePlayerStore.getState().toggle() }}
      >
        <img key={id} src={`/api/v1/pictures/${id}.webp`} alt="" onError={(event) => { event.target.hidden = true }} />
        <span>{playing ? <PauseIcon /> : <PlayIcon />}</span>
      </button>
    </div>
  )
}
