// One record, close up: its picture, who made it, and every excerpt. Over the page.
// Props: record (null: closed), list (what plays after it), dig, onYear, onClose.
import { useEffect, useRef } from 'react'
import { t, useLanguage } from '../lib/words'
import { CloseIcon } from '../player/icons'
import usePlayer from './player'
import { Picture } from './Wall'

export default function Sheet({ record, list, dig, onYear, onClose }) {
  useLanguage()
  const dialog = useRef(null)
  const gone = usePlayer((s) => s.gone)
  const playing = usePlayer((s) => s.track?.video)
  useEffect(() => {
    if (record && !dialog.current.open) dialog.current.showModal()
    if (!record && dialog.current.open) dialog.current.close()
  }, [record])
  const leave = (then) => { onClose(); then() }
  return (
    <dialog ref={dialog} className="sheet" aria-labelledby="sheet-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      {record && (
        <div className="sheet-in">
          <Picture record={record} eager />
          <div className="sheet-words">
            <h2 id="sheet-title" tabIndex={-1}>{record.title}</h2>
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
          </div>
          <button type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}><CloseIcon /></button>
        </div>
      )}
    </dialog>
  )
}
