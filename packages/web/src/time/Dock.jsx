// The player at the bottom of the page of the years. Its video is always in sight and pauses
// when the page is hidden, as YouTube asks. Nothing of YouTube is loaded before the first Play.
import { useEffect, useRef, useState } from 'react'
import useYouTube, { COVERED, HOST, setVideoPlayer, videoKeys, videoPlayer } from '../player/youtube'
import { CloseIcon, NextIcon, PauseIcon, PlayIcon } from '../player/icons'
import { t, useLanguage } from '../lib/words'
import usePlayer, { toggle } from './player'
import Picture from './Picture'

const STATES = { 1: 'playing', 2: 'paused', 3: 'loading' }
const ENDED = 0
const BUFFERING = 3
const BLOCKED_AFTER = 4000 // ms without a start: a phone wants the tap on the video itself

/** The picture of the record, and its video under it once that one shows nothing but itself. */
function Screen({ record, video }) {
  const YT = useYouTube((s) => s.YT)
  const box = useRef(null)
  const player = useRef(null)
  const wanted = useRef(video)
  const turn = usePlayer((s) => s.turn)
  const loaded = useRef(turn)
  useEffect(() => { useYouTube.getState().load() }, [])

  useEffect(() => {
    if (!YT) return
    const holder = box.current
    const slot = document.createElement('div') // YouTube replaces it: React must not own it
    holder.appendChild(slot)
    const made = new YT.Player(slot, {
      host: HOST, videoId: wanted.current, width: '100%', height: '100%',
      playerVars: videoKeys(),
      events: {
        onReady: ({ target }) => {
          player.current = target
          setVideoPlayer(target)
          const frame = target.getIframe?.()
          if (frame) { frame.title = t('Video of the record'); frame.tabIndex = -1 }
          if (target.getVideoData?.().video_id !== wanted.current) target.loadVideoById(wanted.current)
          else target.playVideo()
        },
        onStateChange: ({ data }) => {
          if (data === ENDED) usePlayer.getState().step(1)
          else if (STATES[data]) usePlayer.getState().say(STATES[data])
        },
        // Safari on a phone: known at once, no need to wait for BLOCKED_AFTER.
        onAutoplayBlocked: () => { if (usePlayer.getState().status !== 'playing') usePlayer.getState().say('blocked') },
        onError: () => usePlayer.getState().lost(),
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

  // The wait starts again with every video, once the player is there. One that loads, on a slow
  // line, has started: only a video that stands still wants a tap.
  const status = usePlayer((s) => s.status)
  useEffect(() => {
    if (!YT || status !== 'loading') return
    const timer = setInterval(() => {
      if (player.current?.getPlayerState?.() !== BUFFERING) usePlayer.getState().say('blocked')
    }, BLOCKED_AFTER)
    return () => clearInterval(timer)
  }, [YT, status, turn])

  useEffect(() => {
    if (loaded.current === turn) return
    loaded.current = turn
    wanted.current = video
    player.current?.loadVideoById?.(video) // also the one that just played: from its start
  }, [turn, video])

  const [clear, setClear] = useState(false)
  if (clear && status !== 'playing') setClear(false)
  useEffect(() => {
    if (status !== 'playing') return
    const timer = setTimeout(() => setClear(true), COVERED)
    return () => clearTimeout(timer)
  }, [status, turn])

  return (
    <div className="dock-screen" data-video={video} data-clear={clear ? '' : undefined}>
      <div ref={box} />
      <div className="dock-cover"><Picture record={record} eager />{status === 'blocked' && <span className="tile-sign"><PlayIcon /></span>}</div>
    </div>
  )
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Where the track is, and a way to go elsewhere in it. */
function Progress({ video, turn }) {
  const [at, setAt] = useState({ turn, now: 0, whole: 0 })
  useEffect(() => {
    const look = () => {
      const player = videoPlayer()
      const whole = player?.getDuration?.() || 0
      if (whole && player.getVideoData?.().video_id === video) setAt({ turn, now: player.getCurrentTime?.() || 0, whole })
    }
    const timer = setInterval(look, 500)
    return () => clearInterval(timer)
  }, [video, turn])
  const { now, whole } = at.turn === turn ? at : { now: 0, whole: 0 }
  const go = (to) => {
    if (!whole) return
    videoPlayer()?.seekTo?.(to, true)
    setAt({ turn, now: to, whole })
  }
  return (
    <div className="dock-progress">
      <small>{clock(now)}</small>
      <input type="range" min="0" max={Math.max(1, Math.round(whole))} value={Math.round(now)} aria-disabled={!whole || undefined} aria-label={t('Position in the track')} aria-valuetext={clock(now)} style={{ '--at': `${whole ? (now / whole) * 100 : 0}%` }} onChange={(e) => go(Number(e.target.value))} />
      <small>{whole ? clock(whole) : '–:––'}</small>
    </div>
  )
}

export default function Dock({ open }) {
  useLanguage()
  const { record, track, list, gone, status, refused, turn, play, step, close } = usePlayer()
  const YT = useYouTube((s) => s.YT)
  const failed = useYouTube((s) => s.failed)
  const [seen, setSeen] = useState(failed) // the failures before the visitor asked again
  const again = () => { setSeen(failed); useYouTube.getState().load() }
  // The player leaves with its button: a keyboard goes on from the records.
  const leave = () => { close(); document.querySelector('.wall h2')?.focus({ preventScroll: true }) }
  if (!track) return null
  const off = status === 'off'
  const switchOn = () => { useYouTube.getState().choose('yes'); play(record, track) }
  return (
    <aside className="dock" aria-label={t('Player')} data-status={status}>
      {!off && <Screen record={record} video={track.video} />}
      <div className="dock-keys">
        <button type="button" className="back" aria-label={t('Previous')} onClick={() => step(-1)}><NextIcon /></button>
        <button type="button" className="main" aria-label={t(status === 'playing' ? 'Pause' : 'Play')} disabled={off} onClick={toggle}>
          {status === 'playing' ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" aria-label={t('Next')} onClick={() => step(1)}><NextIcon /></button>
      </div>
      <div className="dock-words">
        <button type="button" onClick={() => open(record, list)}>{record.title}</button>
        <span>{[record.artist, record.label, record.year].filter(Boolean).join(' · ')}</span>
        {!off && !YT && failed > seen && <small role="alert">{t('It did not load.')} <button type="button" onClick={again}>{t('Retry')}</button></small>}
        {refused && <small role="alert">{t('This does not play here for now.')}</small>}
        {/* Always there: a message that comes with its text already in it may not be read aloud. */}
        <small role="status">
          {status === 'blocked' && t('Tap the picture to start.')}
          {off && <>{t('Videos are switched off.')} <button type="button" onClick={switchOn}>{t('Switch them on')}</button></>}
        </small>
      </div>
      <Progress video={track.video} turn={turn} />
      {record.tracks.length > 1 && (
        <ol className="dock-tracks" aria-label={t('Tracks')}>
          {record.tracks.map((other, i) => (
            <li key={other.video + i}>
              <button type="button" disabled={!!gone[other.video]} aria-current={other.video === track.video || undefined} aria-label={other.name || `${i + 1}`} title={other.name} onClick={() => play(record, other)}>{i + 1}</button>
            </li>
          ))}
        </ol>
      )}
      {record.forSale && <a className="dock-sale" href={`/?tab=browse&release=${record.id}`}>{t('In stock')}</a>}
      <button type="button" className="dock-close" aria-label={t('Close the player')} onClick={leave}><CloseIcon /></button>
    </aside>
  )
}
