// The record that plays while another one is in front: sleeve,
// title, artist, pause, next, close. Above the bottom bar, under the top bar on a stop.
// Props: none. States: hidden, loading, playing, paused, "Tap to play", failed.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import usePlayerStore from '../stores/usePlayerStore'
import useStore from '../stores/useStore'
import useDevice from '../hooks/useDevice'
import { t, useLanguage } from '../lib/words'
import { share } from './clock'
import { CloseIcon, NextIcon, PauseIcon, PlayIcon, Spinner } from './icons'

function Cover({ src }) {
  const [failed, setFailed] = useState(null)
  if (!src || failed === src) return <span className="strip-cover plain" aria-hidden="true" />
  return <img className="strip-cover" src={src} alt="" onError={() => setFailed(src)} />
}

/** Open the place that plays, on the record that plays. */
function openRecord() {
  const { place, current, record } = usePlayerStore.getState()
  const { open } = useStore.getState()
  const sku = current.sku
  const listed = place?.kind === 'list' && place.skus.includes(sku)
  if (place && ['genre', 'city', 'artist', 'label'].includes(place.kind)) {
    open({ kind: place.kind, id: place.id, title: place.title }, { sku, push: true })
    return
  }
  const skus = listed ? place.skus : [sku]
  open({ kind: 'list', id: listed ? place.id : 'playing', title: listed ? place.title : record.title, skus }, { sku, push: true })
}

export default function PlayerStrip() {
  useLanguage()
  const current = usePlayerStore((s) => s.current)
  const record = usePlayerStore((s) => s.record)
  const status = usePlayerStore((s) => s.status)
  const time = usePlayerStore((s) => s.time)
  const length = usePlayerStore((s) => s.length)
  const hasNext = usePlayerStore((s) => !!s.current && s.hasNext())
  const dock = usePlayerStore((s) => s.dock)
  const onStop = useStore((s) => !!s.stop && !s.page)
  const { layout } = useDevice()

  // The button of the dock is there for this record.
  if (!current || !record || dock === current.sku) return null

  const playing = status === 'playing'
  const state = status === 'loading' ? 'Loading…' : status === 'blocked' ? 'Tap to play' : null
  const artists = record.artists?.join(', ') ?? ''
  const strip = (
    <div className="player-strip" data-part="PlayerStrip" data-state={status} role="region" aria-label={t('Player')}>
      <span className="pbar" aria-hidden="true"><i style={{ width: `${share(time, length)}%` }} /></span>
      <button type="button" className="strip-title" onClick={openRecord}>
        <Cover src={record.image?.thumb} />
        <span>
          <b>{record.title}</b>
          <small className="soft">{state ? t(state) : artists}</small>
          <span className="sr">, {t('open this record')}</span>
        </span>
      </button>
      <button
        type="button"
        className="strip-button strip-toggle"
        aria-label={t(playing ? 'Pause' : state ?? 'Play')}
        onClick={() => usePlayerStore.getState().toggle()}
      >
        {playing ? <PauseIcon /> : status === 'loading' ? <Spinner /> : <PlayIcon />}
      </button>
      <button
        type="button"
        className="strip-button strip-next"
        aria-label={t('Next record')}
        aria-disabled={!hasNext}
        onClick={() => usePlayerStore.getState().next()}
      >
        <NextIcon />
      </button>
      <button
        type="button"
        className="strip-button strip-close"
        aria-label={t('Close the player')}
        onClick={() => usePlayerStore.getState().quit()}
      >
        <CloseIcon />
      </button>
    </div>
  )
  // On a stop it stands under the top bar: the bottom of the screen belongs to Buy.
  const top = onStop && layout !== 'computer' ? document.querySelector('.app-top') : null
  return top ? createPortal(strip, top) : strip
}
