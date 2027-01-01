// The player at the bottom of the page of the years. Its video is always in sight and pauses
// when the page is hidden, as YouTube asks. Nothing of YouTube is loaded before a yes.
import { useEffect, useRef, useState } from 'react'
import useYouTube, { HOST, setVideoPlayer } from '../player/youtube'
import { CloseIcon, NextIcon, OutIcon, PauseIcon, PlayIcon } from '../player/icons'
import { t, useLanguage } from '../lib/words'
import usePlayer, { onYouTube, toggle } from './player'

const STATES = { 1: 'playing', 2: 'paused', 3: 'loading' }
const ENDED = 0
const BLOCKED_AFTER = 4000 // ms without a start: a phone wants the tap on the video itself

function Screen({ video }) {
  const YT = useYouTube((s) => s.YT)
  const failed = useYouTube((s) => s.failed)
  const [seen, setSeen] = useState(failed) // the failures before the visitor asked again
  const box = useRef(null)
  const player = useRef(null)
  const wanted = useRef(video)
  useEffect(() => { useYouTube.getState().load() }, [])

  useEffect(() => {
    if (!YT) return
    const holder = box.current
    const slot = document.createElement('div') // YouTube replaces it: React must not own it
    holder.appendChild(slot)
    const made = new YT.Player(slot, {
      host: HOST, videoId: wanted.current, width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: ({ target }) => {
          player.current = target
          setVideoPlayer(target)
          const frame = target.getIframe?.()
          if (frame) frame.title = 'YouTube player'
          if (target.getVideoData?.().video_id !== wanted.current) target.loadVideoById(wanted.current)
          else target.playVideo()
        },
        onStateChange: ({ data }) => {
          if (data === ENDED) usePlayer.getState().step(1)
          else if (STATES[data]) usePlayer.getState().say(STATES[data])
        },
        // Safari on a phone: known at once, no need to wait for BLOCKED_AFTER.
        onAutoplayBlocked: () => { if (usePlayer.getState().status !== 'playing') usePlayer.getState().say('blocked') },
        onError: ({ data }) => usePlayer.getState().lost(data),
      },
    })
    const hide = () => { if (document.hidden) player.current?.pauseVideo?.() }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      player.current = null
      setVideoPlayer(null)
      try { made.destroy?.() } catch { /* already gone with its script */ }
      holder.replaceChildren()
    }
  }, [YT])

  // The wait starts again with every video, once the player is there.
  const status = usePlayer((s) => s.status)
  useEffect(() => {
    if (!YT || status !== 'loading') return
    const timer = setTimeout(() => usePlayer.getState().say('blocked'), BLOCKED_AFTER)
    return () => clearTimeout(timer)
  }, [YT, status, video])

  useEffect(() => {
    if (wanted.current === video) return
    wanted.current = video
    player.current?.loadVideoById?.(video)
  }, [video])

  const again = () => { setSeen(failed); useYouTube.getState().load() }
  return (
    <div className="dock-screen" data-video={video}>
      <div ref={box} />
      {!YT && failed > seen && <p role="alert">{t('YouTube did not answer.')} <button type="button" onClick={again}>{t('Retry')}</button></p>}
    </div>
  )
}

export default function Dock({ onYear }) {
  useLanguage()
  const { record, track, status, refused, step, close } = usePlayer()
  const allowed = useYouTube((s) => s.answer?.choice === 'yes')
  if (!track || !allowed) return null
  return (
    <aside className="dock" aria-label={t('Player')} data-status={status}>
      <Screen video={track.video} />
      <div className="dock-words">
        <button type="button" className="dock-year" onClick={() => onYear(record.year)}>{record.year}</button>
        <b>{record.title}</b>
        <span>{record.artist}</span>
        {refused && <small role="alert">{t('YouTube refuses to play here for now.')}</small>}
        {status === 'blocked' && <small role="status">{t('Tap the video to start it.')}</small>}
        {!refused && status !== 'blocked' && <small>{track.name}</small>}
        <a href={onYouTube(track.video)} target="_blank" rel="noreferrer">{t('Open on YouTube')}<OutIcon /></a>
      </div>
      <div className="dock-keys">
        <button type="button" className="back" aria-label={t('Previous')} onClick={() => step(-1)}><NextIcon /></button>
        <button type="button" className="main" aria-label={t(status === 'playing' ? 'Pause' : 'Play')} onClick={toggle}>
          {status === 'playing' ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" aria-label={t('Next')} onClick={() => step(1)}><NextIcon /></button>
      </div>
      <button type="button" className="dock-close" aria-label={t('Close the player')} onClick={close}><CloseIcon /></button>
    </aside>
  )
}
