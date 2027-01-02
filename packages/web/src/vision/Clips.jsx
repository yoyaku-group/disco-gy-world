import { useEffect, useRef, useState } from 'react'
import useYouTube, { HOST, SCRIPT_LIMIT } from '../player/youtube'
import { Icon } from './Objects'
import { useCopy } from './words'

const playerState = code => ({ 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' })[code] || 'loading'

// Keep the visible inline frame on mobile. Attach the API to this same
// frame so the tap starts loading immediately, even on a cold WebView.
function InlinePlayer({ clip, controlRef, report }) {
  const t = useCopy()
  const holder = useRef(null)
  const YT = useYouTube(s => s.YT)
  const failures = useYouTube(s => s.failed)
  const [attempt, retry] = useState(failures)
  const [status, set] = useState('loading')
  // A script blocker can leave the embed itself fully functional. Keep its
  // native controls available, with no claim about the playback state.
  const nativeOnly = !YT && failures !== attempt
  const failed = status === 'failed'
  useEffect(() => { report(nativeOnly ? 'native' : status) }, [nativeOnly, status, report])
  useEffect(() => {
    if (failed) return
    const api = useYouTube.getState()
    if (api.start()) api.load()
    const frame = document.createElement('iframe')
    frame.title = clip.title || t('Player')
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.allow = 'autoplay; encrypted-media; fullscreen'
    frame.src = HOST + '/embed/' + clip.id + '?playsinline=1&autoplay=1&enablejsapi=1&origin=' +
      encodeURIComponent(window.location.origin)
    holder.current.replaceChildren(frame)
    return () => frame.remove()
  }, [clip, failed, t])
  useEffect(() => {
    if (!nativeOnly) return
    // The frame owns its controls when the API is unavailable. Repeating a
    // selection should reach those controls without navigating the frame.
    controlRef.current = () => holder.current?.querySelector('iframe')?.focus()
    return () => { controlRef.current = null }
  }, [nativeOnly, controlRef])
  useEffect(() => {
    if (!YT || failed) return
    let disposed = false
    const change = next => { if (!disposed) set(next) }
    const frame = holder.current.firstElementChild
    const player = new YT.Player(frame, {
      videoId: clip.id, host: HOST,
      events: {
        onReady: ({ target }) => {
          if (disposed) return
          controlRef.current = playing => {
            if (playing) target.pauseVideo()
            else target.playVideo()
          }
          // Native autoplay may have started before the API arrived. Keep a
          // pause or end chosen in the frame and only start an unstarted cut.
          const state = target.getPlayerState?.()
          if (state == null || state === -1 || state === 5) target.playVideo()
          else change(playerState(state))
        },
        onStateChange: ({ data }) => {
          change(playerState(data))
        },
        onError: () => change('failed'),
        onAutoplayBlocked: () => change('blocked'),
      },
    })
    return () => {
      disposed = true
      controlRef.current = null
      player.destroy?.()
    }
  }, [YT, clip, controlRef, failed, t])
  useEffect(() => {
    if (nativeOnly || failed || status !== 'loading') return
    // Only the handshake has a deadline. An initialized player can buffer
    // indefinitely and resume at its own position when the network returns.
    const timer = setTimeout(() => {
      if (!controlRef.current) set('failed')
    }, SCRIPT_LIMIT + 5000)
    return () => clearTimeout(timer)
  }, [nativeOnly, failed, status, controlRef])
  if (failed) return <div role="status">
    <p>{t('This video does not play here.')}</p>
    <button onClick={() => { retry(failures); set('loading') }}>{t('Try again')}</button>
  </div>
  return <div className="dv-frame" ref={holder} />
}

// Switching tabs and inspecting another side leave the single player in place.
export function ListeningPanel({ chosen, close, Player, controlRef, report }) {
  const t = useCopy()
  const Frame = Player || InlinePlayer
  const off = useYouTube(s => s.answer?.choice === 'no')
  const choose = useYouTube(s => s.choose)
  useEffect(() => { if (off) report('off') }, [off, report, chosen.id])
  if (off) return <section className="dv-now dv-consent" aria-label={t('Player')}>
      <strong>{chosen.title}</strong>
      <p>{t('Videos are switched off.')}</p>
      <button onClick={() => choose('yes')}>{t('Switch them on')}</button>
      <button onClick={close}>{t('Cancel')}</button>
    </section>
  return <section className="dv-now dv-video" aria-label={t('Player')}>
    <Frame key={chosen.id + '-' + (chosen.request || 0)} clip={chosen} controlRef={controlRef} report={report} />
    <div>
      <button onClick={close} title={t('Close video')} aria-label={t('Close video')}><Icon name="close" /></button>
    </div>
  </section>
}

export default function Clips({ extras, chosen, listen }) {
  const t = useCopy()
  return <div className="dv-clips">
    {extras.map(clip => <button key={clip.id} aria-pressed={clip.id === chosen?.id} onClick={() => listen(clip)}>
      <Icon name="video" />{clip.title || t('Play video')}
    </button>)}
  </div>
}
