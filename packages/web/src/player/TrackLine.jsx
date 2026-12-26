// Owner: lot 3 (player). Track, bar and time of the record in front.
// Props: sku. States: "No excerpt for this record yet", loading, playing, failed.
import { useEffect } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import { langOf, t, useLanguage } from '../lib/words'
import { clock, share } from './clock'

const NONE = 'No excerpt for this record yet'

export default function TrackLine({ sku }) {
  useLanguage()
  const entry = usePlayerStore((s) => s.tracks[sku])
  const mine = usePlayerStore((s) => s.current?.sku === sku)
  const k = usePlayerStore((s) => (s.current?.sku === sku ? s.current.k : 0))
  const status = usePlayerStore((s) => (s.current?.sku === sku ? s.status : 'off'))
  const time = usePlayerStore((s) => (s.current?.sku === sku ? s.time : 0))
  const length = usePlayerStore((s) => (s.current?.sku === sku ? s.length : 0))
  const hasNext = usePlayerStore((s) => s.status === 'failed' && s.hasNext())

  // The excerpts of the record in front are asked when it is opened.
  useEffect(() => { usePlayerStore.getState().prepare(sku) }, [sku])

  if (entry?.status === 'none') {
    return (
      <p className="track-line soft" data-part="TrackLine" data-sku={sku} data-state="none" lang={langOf(NONE)}>
        {t(NONE)}
      </p>
    )
  }
  const track = entry?.list[k]
  // Held back by the browser, nothing to move on to, or excerpts that did not come:
  // a tap tries again.
  const tap = status === 'blocked' || (status === 'failed' && !hasNext)
    || (entry?.status === 'failed' && status !== 'loading')
  const again = () => {
    const player = usePlayerStore.getState()
    if (mine) player.toggle()
    else player.playSku(sku)
  }
  const waiting = status === 'loading' || (!entry && !mine)

  return (
    <div className="track-line" data-part="TrackLine" data-sku={sku} data-state={mine ? status : 'idle'}>
      <span className="track-title">{track?.title}</span>
      {tap ? (
        <button type="button" className="tap-to-play" onClick={again}>
          Tap to play
        </button>
      ) : (
        <span className="track-time soft">{waiting ? 'Loading…' : clock(time)}</span>
      )}
      <span className="pbar" aria-hidden="true"><i style={{ width: `${share(time, length)}%` }} /></span>
    </div>
  )
}
