// "Tracks" of a record.
// Props: sku, awaited (the record has excerpts). States: on its way, none, list, the one that plays.
import { useEffect } from 'react'
import usePlayerStore from '../stores/usePlayerStore'
import { langOf, t, useLanguage } from '../lib/words'

/** "A1 Opening" in its two parts: the position, and the name. */
const parts = (title) => title.match(/^([A-Z]{1,2}\d{0,2}) (.+)$/)?.slice(1) ?? ['', title]

export default function TrackList({ sku, artist, awaited = false }) {
  useLanguage()
  const entry = usePlayerStore((s) => s.tracks[sku])
  const playing = usePlayerStore((s) => (s.current?.sku === sku ? s.current.k : -1))
  const status = usePlayerStore((s) => s.status)

  useEffect(() => { usePlayerStore.getState().prepare(sku) }, [sku])

  const press = (k) => {
    const player = usePlayerStore.getState()
    if (k === playing && status !== 'failed') player.toggle()
    else player.playSku(sku, k)
  }

  return (
    <div className="track-list" data-part="TrackList" data-sku={sku}>
      {/* Its place is kept: the list would push down what the visitor reads. */}
      {awaited && !entry && (
        <div className="track-wait" aria-hidden="true"><p>{t('Tracks')}</p><i /><i /><i /><i /></div>
      )}
      {entry?.status === 'ok' && (
        <>
          <h3 lang={langOf('Tracks')}>{t('Tracks')}</h3>
          <ol>
            {entry.list.map((track, k) => {
              const [position, name] = parts(track.title)
              // Retain credits on compilations and whenever the artist differs.
              const prefix = artist && `${artist} - `
              const title = prefix && name.startsWith(prefix) ? name.slice(prefix.length) || name : name
              return (
                <li key={track.url}>
                  <button type="button" aria-current={k === playing || undefined} onClick={() => press(k)}>
                    <b>{position}</b> <span>{title}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </div>
  )
}
