// Who made a record, where it comes from, and every excerpt of it. On its sheet and beside the crate.
// Props: record, list (what plays after it), dig, onYear, leave (what to do before going elsewhere).
import { t, useLanguage } from '../lib/words'
import usePlayer from './player'

export default function Details({ record, list, dig, onYear, leave = (then) => then() }) {
  useLanguage()
  const gone = usePlayer((s) => s.gone)
  const playing = usePlayer((s) => (s.record?.id === record.id ? s.track?.video : null)) // two records may share one video
  return (
    <>
      <p><button type="button" onClick={() => leave(() => dig(record.artist))}>{record.artist}</button></p>
      <p className="soft">
        {record.label && <button type="button" onClick={() => leave(() => dig(record.label))}>{record.label}</button>}
        {record.year && <button type="button" onClick={() => leave(() => onYear(record.year))}>{record.year}</button>}
      </p>
      {record.note && <p className="soft">{record.note}</p>}
      {record.tracks.length > 0 && (
        <ol>
          {record.tracks.map((track, i) => (
            <li key={track.video + i}>
              <button type="button" disabled={!!gone[track.video]} aria-current={playing === track.video || undefined} onClick={() => leave(() => usePlayer.getState().play(record, track, list))}>
                <em>{i + 1}</em><span>{track.name || record.title}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <a href={`/?tab=browse&release=${record.id}`}>{t(record.forSale ? 'In stock: see the record' : 'See the record')}</a>
    </>
  )
}
