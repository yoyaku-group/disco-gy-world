import { useEffect, useRef, useState, useCallback, useSyncExternalStore } from 'react'
import useStore from '../stores/useStore'
import useAudioStore from '../stores/useAudioStore'
import useYouTube from '../lib/youtube'
import {
  addWant, removeWant, fetchWantlistIds, getSession, getSessionToken, subscribeSession,
} from '../lib/discogsApi'
import './MusicPlayer.css'

/**
 * Extract a YouTube video ID from various URL formats.
 */
function extractVideoId(url) {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.hostname.includes('youtube.com')) return u.searchParams.get('v')
    if (u.hostname === 'youtu.be') return u.pathname.slice(1)
  } catch {
    return null
  }
  return null
}

/**
 * Build a search query string for YouTube.
 */
function buildSearchQuery(track) {
  if (!track) return ''
  return `${track.artist || ''} ${track.title || ''} full`.trim()
}

/**
 * Format seconds to m:ss display.
 */
function formatTime(s) {
  if (!s || isNaN(s)) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

export default function MusicPlayer() {
  const currentTrack = useStore(s => s.currentTrack)
  const setPlaying = useStore(s => s.setPlaying)
  const setCurrentTrack = useStore(s => s.setCurrentTrack)
  const playerQueue = useStore(s => s.playerQueue)
  const playerIndex = useStore(s => s.playerIndex)
  const playNext = useStore(s => s.playNext)
  const playPrev = useStore(s => s.playPrev)
  const shuffleMode = useStore(s => s.shuffleMode)
  const toggleShuffle = useStore(s => s.toggleShuffle)
  const setAudioPlaying = useAudioStore(s => s.setPlaying)
  const setPlayerCollapsedStore = useStore(s => s.setPlayerCollapsed)
  const wantlistIds = useStore(s => s.wantlistIds)
  const wantlistLoaded = useStore(s => s.wantlistLoaded)
  const setWantlistIds = useStore(s => s.setWantlistIds)
  const markWant = useStore(s => s.markWant)
  const setShowYoyakuLogin = useStore(s => s.setShowYoyakuLogin)
  const youtubeAllowed = useYouTube(s => s.answer?.choice === 'yes')
  const youtubeRefused = useYouTube(s => s.answer?.choice === 'no')
  const askYouTube = useYouTube(s => s.ask)
  const loadYouTube = useYouTube(s => s.load)
  const YT = useYouTube(s => s.YT)

  const playerRef = useRef(null)
  const progressInterval = useRef(null)
  const ytContainerRef = useRef(null)

  const [isPlaying, setIsPlaying] = useState(false)
  const [showSearchButton, setShowSearchButton] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [showVideo, setShowVideo] = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)

  const [wantBusy, setWantBusy] = useState(false)
  const [wantFlash, setWantFlash] = useState(null) // 'added' | 'removed' | null

  // Sync audio reactivity
  useEffect(() => {
    setAudioPlaying(!!currentTrack)
  }, [currentTrack, setAudioPlaying])

  // Load the Discogs wantlist mirror once per session (only when logged in)
  useEffect(() => {
    if (wantlistLoaded || !getSessionToken()) return
    let cancelled = false
    fetchWantlistIds().then(ids => {
      if (!cancelled && ids) setWantlistIds(ids)
    })
    return () => { cancelled = true }
  }, [wantlistLoaded, setWantlistIds])

  const trackDiscogsId = currentTrack?.discogsId || null
  const isWanted = trackDiscogsId ? !!wantlistIds[String(trackDiscogsId)] : false
  // The heart writes to the visitor's Discogs wantlist: nothing without the sign-in
  const { available } = useSyncExternalStore(subscribeSession, getSession)
  const showHeart = available && !!trackDiscogsId

  const handleToggleWant = useCallback(async () => {
    if (!trackDiscogsId || wantBusy) return
    if (!getSessionToken()) {
      setShowYoyakuLogin(true)
      return
    }
    const wanted = !!useStore.getState().wantlistIds[String(trackDiscogsId)]
    markWant(trackDiscogsId, !wanted) // optimistic
    setWantBusy(true)
    const ok = wanted ? await removeWant(trackDiscogsId) : await addWant(trackDiscogsId)
    setWantBusy(false)
    if (!ok) {
      markWant(trackDiscogsId, wanted) // revert
      if (getSession().reconnect) setShowYoyakuLogin(true)
      return
    }
    setWantFlash(wanted ? 'removed' : 'added')
    setTimeout(() => setWantFlash(null), 1600)
  }, [trackDiscogsId, wantBusy, markWant, setShowYoyakuLogin])

  // Sync collapsed state to store so Minimap/LayerControls can react
  useEffect(() => {
    setPlayerCollapsedStore(collapsed)
  }, [collapsed, setPlayerCollapsedStore])

  // Nothing comes from YouTube before a yes, nor before there is something to play
  useEffect(() => {
    if (youtubeAllowed && currentTrack) loadYouTube()
  }, [youtubeAllowed, currentTrack, loadYouTube])

  // Stable callback refs for playNext to avoid re-creating player on playNext change
  const playNextRef = useRef(playNext)
  useEffect(() => { playNextRef.current = playNext }, [playNext])

  // Create/destroy YT.Player when track changes
  useEffect(() => {
    if (!currentTrack) {
      // Destroy player
      if (playerRef.current) {
        playerRef.current.destroy()
        playerRef.current = null
      }
      if (progressInterval.current) clearInterval(progressInterval.current)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the display together with the YouTube player destroyed above
      setIsPlaying(false)
      setShowSearchButton(false)
      setProgress(0)
      setDuration(0)
      setCurrentTime(0)
      setShowVideo(false)
      return
    }

    const videoId = extractVideoId(currentTrack.youtube)
    if (!videoId) {
      setShowSearchButton(true)
      setIsPlaying(false)
      // Auto-advance if queue has more tracks
      if (playerQueue.length > 1) {
        const t = setTimeout(() => playNextRef.current(), 1500)
        return () => clearTimeout(t)
      }
      return
    }

    setShowSearchButton(false)
    setProgress(0)
    setDuration(0)
    setCurrentTime(0)

    if (!youtubeAllowed || !YT) {
      setIsPlaying(false)
      return
    }

    // Tear the previous player down in this order — polling, then the video,
    // then destroy, then the DOM. Reversing any pair is what produced the
    // "Failed to execute 'postMessage' on 'DOMWindow': The target origin
    // provided does not match the recipient window's origin" spam: the API
    // keeps posting `listening` frames to an iframe whose contentWindow has
    // already gone to about:blank (origin "null"), forever, once per poll.
    if (progressInterval.current) clearInterval(progressInterval.current)
    if (playerRef.current) {
      try { playerRef.current.stopVideo?.() } catch { /* half-initialised player */ }
      try { playerRef.current.destroy?.() } catch { /* already gone */ }
      playerRef.current = null
    }

    // YouTube replaces the target element with an iframe on each Player() call.
    // Re-insert a fresh div inside the stable wrapper so the wrapper stays in DOM.
    // This runs *after* destroy() on purpose: emptying the wrapper first would
    // pull the iframe out from under a player that still owns it.
    const wrapper = ytContainerRef.current
    if (!wrapper) return
    while (wrapper.firstChild) wrapper.removeChild(wrapper.firstChild)
    const targetDiv = document.createElement('div')
    wrapper.appendChild(targetDiv)

    // Chrome/Safari require `allow="autoplay"` on the iframe for programmatic
    // play to emit audio — YT IFrame API does NOT set this by default. Patch
    // via MutationObserver so we catch the iframe the instant YT inserts it,
    // before its load event fires.
    const ytIframeObserver = new MutationObserver((_m, obs) => {
      const iframe = wrapper.querySelector('iframe')
      if (iframe) {
        iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture')
        iframe.setAttribute('allowfullscreen', 'true')
        obs.disconnect()
      }
    })
    ytIframeObserver.observe(wrapper, { childList: true, subtree: true })

    playerRef.current = new YT.Player(targetDiv, {
      host: 'https://www.youtube-nocookie.com',
      videoId,
      playerVars: {
        autoplay: 1,
        controls: 0,
        modestbranding: 1,
        rel: 0,
        enablejsapi: 1,
        playsinline: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: (e) => {
          // onReady can land *after* the effect re-ran for a new track (YT is
          // slow to init). That player is already destroyed: playing it would
          // put a second track behind the current one, and polling it would
          // post messages at a dead iframe.
          if (e.target !== playerRef.current) return
          // Belt + suspenders: ensure iframe has autoplay permission (also set via
          // MutationObserver above) AND force playVideo() in case the autoplay=1
          // playerVar was ignored due to browser autoplay policy.
          try {
            const iframe = e.target.getIframe && e.target.getIframe()
            if (iframe && !iframe.hasAttribute('allow')) {
              iframe.setAttribute('allow', 'autoplay; encrypted-media')
            }
            e.target.playVideo()
          } catch { /* ignore */ }
          const d = e.target.getDuration()
          setDuration(d)
          setIsPlaying(true)
          // Poll progress.
          if (progressInterval.current) clearInterval(progressInterval.current)
          progressInterval.current = setInterval(() => {
            if (playerRef.current?.getCurrentTime) {
              const t = playerRef.current.getCurrentTime()
              const dur = playerRef.current.getDuration()
              setCurrentTime(t)
              setDuration(dur)
              setProgress(dur > 0 ? t / dur : 0)
            }
          }, 500)
        },
        onStateChange: (e) => {
          // 0=ended, 1=playing, 2=paused
          if (e.data === 0) playNextRef.current()
          if (e.data === 1) setIsPlaying(true)
          if (e.data === 2) setIsPlaying(false)
        },
        onError: () => {
          setIsPlaying(false)
          // Auto-advance on embed error if queue has more tracks
          if (playerQueue.length > 1) {
            setTimeout(() => playNextRef.current(), 1500)
          }
        },
      },
    })

    return () => {
      if (progressInterval.current) clearInterval(progressInterval.current)
      // Destroy player on unmount to prevent iframe/audio leaks
      if (playerRef.current) {
        try { playerRef.current.stopVideo?.() } catch { /* half-initialised */ }
        try { playerRef.current.destroy?.() } catch { /* already gone */ }
        playerRef.current = null
      }
    }
  }, [currentTrack, YT, youtubeAllowed])

  // Seek handler
  function handleSeek(e) {
    const bar = e.currentTarget
    const rect = bar.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    if (playerRef.current?.seekTo && duration > 0) {
      playerRef.current.seekTo(ratio * duration, true)
      setProgress(ratio)
      setCurrentTime(ratio * duration)
    }
  }

  // Play/Pause toggle
  function handlePlayPause() {
    if (videoId && !youtubeAllowed) return askYouTube(youtubeRefused ? 'choice' : 'video')
    if (!playerRef.current) return
    if (isPlaying) {
      playerRef.current.pauseVideo()
    } else {
      playerRef.current.playVideo()
    }
  }

  const handleClose = useCallback(() => {
    if (progressInterval.current) clearInterval(progressInterval.current)
    if (playerRef.current) {
      try { playerRef.current.stopVideo?.() } catch { /* half-initialised */ }
      try { playerRef.current.destroy?.() } catch { /* already gone */ }
      playerRef.current = null
    }
    setCurrentTrack(null)
    setPlaying(false)
    setAudioPlaying(false)
    setIsPlaying(false)
    setShowSearchButton(false)
    setCollapsed(false)
    setShowVideo(false)
    setProgress(0)
    setDuration(0)
    setCurrentTime(0)
  }, [setCurrentTrack, setPlaying, setAudioPlaying])

  function handlePrev() { playPrev() }
  function handleNext() { playNext() }

  function handleOpenYouTube() {
    const query = buildSearchQuery(currentTrack)
    if (query) {
      window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, '_blank')
    }
  }

  const videoId = currentTrack ? extractVideoId(currentTrack.youtube) : null
  const thumbnailUrl = videoId && youtubeAllowed
    ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`
    : null
  const hasQueue = playerQueue.length > 1
  const queueLabel = hasQueue ? `${playerIndex + 1} / ${playerQueue.length}` : null

  // Single stable YT container + conditional player UI
  return (
    <>
    {/* YT player container — ALWAYS in DOM, never moves between branches */}
    <div id="yt-player-hidden" ref={ytContainerRef} className="music-player-iframe-hidden" />

    {/* No track — nothing else to render */}
    {!currentTrack ? null : collapsed ? (
      <div className="music-player music-player--collapsed" role="region" aria-label="Music player (minimized)">
        <button className="music-player-expand" onClick={() => setCollapsed(false)} aria-label="Expand player" title="Expand">
          &#9650;
        </button>
        <div className="music-player-info music-player-info--collapsed">
          <span className="music-player-title music-player-title--collapsed">
            {currentTrack.artist} — {currentTrack.title}
          </span>
        </div>
        {showHeart && (
          <button
            className={`music-player-btn music-player-btn--want${isWanted ? ' music-player-btn--wanted' : ''}`}
            onClick={handleToggleWant}
            disabled={wantBusy}
            aria-label={isWanted ? 'Remove from Discogs wantlist' : 'Add to Discogs wantlist'}
            title={isWanted ? 'In your Discogs wantlist' : 'Add to Discogs wantlist'}
          >
            {isWanted ? '♥' : '♡'}
          </button>
        )}
        {hasQueue && (
          <button className="music-player-btn" onClick={handlePrev} aria-label="Previous" disabled={!shuffleMode && playerIndex <= 0}>&#9198;</button>
        )}
        <button className="music-player-btn" onClick={handlePlayPause} aria-label={isPlaying ? 'Pause' : 'Play'}>
          {isPlaying ? '\u23F8' : '\u25B6'}
        </button>
        {hasQueue && (
          <button className="music-player-btn" onClick={handleNext} aria-label="Next" disabled={!shuffleMode && playerIndex >= playerQueue.length - 1}>&#9197;</button>
        )}
        <button className="music-player-close" onClick={handleClose} aria-label="Close">&times;</button>
      </div>
    ) : (
    <div className="music-player" role="region" aria-label={`Music player: ${currentTrack.artist} — ${currentTrack.title}`}>
      {/* Seek bar at top */}
      <div
        className="music-player-seekbar"
        onClick={handleSeek}
        role="slider"
        aria-label="Seek"
        aria-valuenow={Math.round(currentTime)}
        aria-valuemax={Math.round(duration)}
        tabIndex={0}
      >
        <div className="music-player-seekbar-fill" style={{ width: `${progress * 100}%` }} />
        <div className="music-player-seekbar-thumb" style={{ left: `${progress * 100}%` }} />
      </div>

      {/* Thumbnail area */}
      <div
        className="music-player-thumb"
        onMouseEnter={() => setShowVideo(true)}
        onMouseLeave={() => setShowVideo(false)}
      >
        {thumbnailUrl ? (
          <img
            className="music-player-thumb-img"
            src={thumbnailUrl}
            alt={`${currentTrack.artist} — ${currentTrack.title}`}
            draggable={false}
          />
        ) : !videoId && (
          <button
            className="music-player-yt-fallback"
            onClick={handleOpenYouTube}
            aria-label={`Search ${currentTrack.artist} — ${currentTrack.title} on YouTube`}
            title="Search on YouTube"
          >
            {showSearchButton ? 'YT' : '?'}
          </button>
        )}

        {/* PiP video popup on hover — uses same player, just repositioned */}
        {showVideo && thumbnailUrl && !showSearchButton && (
          <div className="music-player-pip">
            <iframe
              className="music-player-pip-iframe"
              src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=0&controls=1&modestbranding=1&rel=0&playsinline=1`}
              title={`Video: ${currentTrack.artist} — ${currentTrack.title}`}
              allow="autoplay; encrypted-media"
              allowFullScreen={false}
            />
          </div>
        )}
      </div>

      {/* Track info */}
      <div className="music-player-info">
        <div className="music-player-title">
          <span className="music-player-artist">{currentTrack.artist}</span>
          <span className="music-player-separator"> — </span>
          <span className="music-player-track-name">{currentTrack.title}</span>
          {currentTrack.genre && (
            <span className="music-player-genre-badge">{currentTrack.genre}</span>
          )}
        </div>
        <div className="music-player-meta">
          {videoId && youtubeRefused ? (
            <span className="music-player-youtube">
              YouTube is off here. <button onClick={() => askYouTube('choice')}>Change my choice</button>
            </span>
          ) : (
            <span className="music-player-time">{formatTime(currentTime)} / {formatTime(duration)}</span>
          )}
          {currentTrack.year && <span>{currentTrack.year}</span>}
          {queueLabel && <span className="music-player-track-counter">{queueLabel}</span>}
        </div>
      </div>

      {/* Center playback controls */}
      <div className="music-player-controls" role="group" aria-label="Playback controls">
        {hasQueue && (
          <button
            className="music-player-btn music-player-btn--nav"
            onClick={handlePrev}
            aria-label="Previous track"
            title="Previous"
            disabled={!shuffleMode && playerIndex <= 0}
          >
            &#9198;
          </button>
        )}
        <button
          className="music-player-btn music-player-btn--play"
          onClick={handlePlayPause}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? '\u23F8' : '\u25B6'}
        </button>
        {hasQueue && (
          <button
            className="music-player-btn music-player-btn--nav"
            onClick={handleNext}
            aria-label="Next track"
            title="Next"
            disabled={!shuffleMode && playerIndex >= playerQueue.length - 1}
          >
            &#9197;
          </button>
        )}
      </div>

      {/* Right-side actions */}
      <div className="music-player-actions" role="group" aria-label="Player actions">
        {showHeart && (
          <button
            className={`music-player-btn music-player-btn--sm music-player-btn--want${isWanted ? ' music-player-btn--wanted' : ''}`}
            onClick={handleToggleWant}
            disabled={wantBusy}
            aria-label={isWanted ? 'Remove from Discogs wantlist' : 'Add to Discogs wantlist'}
            title={isWanted ? 'In your Discogs wantlist — click to remove' : 'Add to Discogs wantlist'}
          >
            {isWanted ? '♥' : '♡'}
          </button>
        )}
        {wantFlash && (
          <span className="music-player-want-flash" role="status">
            {wantFlash === 'added' ? 'Added to wantlist' : 'Removed'}
          </span>
        )}
        {hasQueue && (
          <button
            className={`music-player-btn music-player-btn--sm${shuffleMode ? ' music-player-btn--active' : ''}`}
            onClick={toggleShuffle}
            aria-label={shuffleMode ? 'Disable shuffle' : 'Enable shuffle'}
            title={shuffleMode ? 'Shuffle on' : 'Shuffle off'}
          >
            &#8645;
          </button>
        )}
        {queueLabel && (
          <span className="music-player-queue-badge" title="Queue position">{queueLabel}</span>
        )}
        <button className="music-player-btn music-player-btn--sm" onClick={() => setCollapsed(true)} aria-label="Minimize player" title="Minimize">
          &#9660;
        </button>
        <button className="music-player-btn music-player-btn--sm music-player-btn--close" onClick={handleClose} aria-label="Close music player" title="Close">
          &times;
        </button>
      </div>
    </div>
    )}
    </>
  )
}
