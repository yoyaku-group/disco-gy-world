// The round button of the dock.
// Props: record or track (the one in front; neither on the end card).
// States: play, pause, loading, "Tap to play", cannot act (aria-disabled).
import { useLayoutEffect } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import { t, useLanguage } from '../lib/words'
import { sameTrack } from './tracks'
import { PauseIcon, PlayIcon, Spinner } from './icons'

const NAMES = { playing: 'Pause', loading: 'Loading…', blocked: 'Tap to play' }

export default function PlayButton({ record, track }) {
  useLanguage()
  const status = usePlayerStore((s) => s.status)
  const mine = usePlayerStore((s) => (record ? s.current?.sku === record.sku : sameTrack(s.video, track)))
  const can = usePlayerStore((s) => {
    if (record) return record.has_audio !== false && s.tracks[record.sku]?.status !== 'none'
    return !!track?.video && s.youtube !== 'no' && !s.gone[track.video]
  })
  const sku = record?.sku
  useLayoutEffect(() => {
    if (!sku) return
    usePlayerStore.setState({ dock: sku })
    return () => usePlayerStore.setState({ dock: null })
  }, [sku])
  if (!record && !track) return null
  const state = !can ? 'none' : mine ? status : 'idle'

  const press = () => {
    const player = usePlayerStore.getState()
    if (!can) return
    if (mine) player.toggle()
    else if (record) player.play(record, 0)
    else player.playVideo(track)
  }

  return (
    <button
      type="button"
      className="btn btn-dark play"
      data-part="PlayButton"
      data-state={state}
      // A record of the shop has excerpts, a track of our selection a video.
      aria-label={state === 'none' ? (record ? 'No excerpt to play' : 'No video to play') : t(NAMES[state] ?? 'Play')}
      aria-disabled={!can}
      onClick={press}
    >
      {state === 'playing' ? <PauseIcon /> : state === 'loading' ? <Spinner /> : <PlayIcon />}
    </button>
  )
}
