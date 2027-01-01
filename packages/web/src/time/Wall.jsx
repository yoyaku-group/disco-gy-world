// The records: a drawn disc (no picture comes from Discogs), who made it, and what can be heard.
import { useEffect, useRef } from 'react'
import { t, useLanguage } from '../lib/words'
import usePlayer, { onYouTube } from './player'

const SEARCHED = 480 // records without sound in a row, then the music stops
const AHEAD = 5 // pages that come by themselves, then a button: the foot of the page stays in reach

export function Card({ record, hue, list, dig, onYear }) {
  const video = usePlayer((s) => (s.record?.id === record.id ? s.track?.video : null))
  const status = usePlayer((s) => (s.record?.id === record.id ? s.status : null))
  const gone = usePlayer((s) => s.gone)
  const heard = record.tracks.filter((track) => !gone[track.video])
  const play = (track) => usePlayer.getState().play(record, track, list)
  return (
    <li className="card" style={{ '--hue': hue }} data-on={video ? status : undefined}>
      <button type="button" className="disc" disabled={!heard.length} aria-label={t('Play {title}', { title: record.title })} onClick={() => play(heard[0])}>
        <i style={{ '--turn': `${(record.id * 47) % 360}deg` }} />
      </button>
      <div className="card-words">
        <a href={`/?tab=browse&release=${record.id}`}>{record.title}</a>
        <button type="button" onClick={() => dig(record.artist)}>{record.artist}</button>
        <small>
          {onYear && record.year && <><button type="button" className="card-year" onClick={() => onYear(record.year)}>{record.year}</button> </>}
          {record.label && <button type="button" onClick={() => dig(record.label)}>{record.label}</button>}
          {record.label && record.note && ' · '}{record.note}
        </small>
        {record.forSale && <a className="card-sale" href={`/?tab=browse&release=${record.id}`}>{t('In stock')}</a>}
      </div>
      {record.tracks.length > 0 && (
        <ol>
          {record.tracks.map((track, i) => (
            <li key={track.video + i}>
              {gone[track.video] === 'there' ? (
                <a href={onYouTube(track.video)} target="_blank" rel="noreferrer">
                  <em>{i + 1}</em><span>{track.name || record.title}</span><small>YouTube ↗</small>
                </a>
              ) : (
                <button type="button" disabled={!!gone[track.video]} aria-current={video === track.video || undefined} onClick={() => play(track)}>
                  <em>{i + 1}</em><span>{track.name || record.title}</span>
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

/** Pages of the archive (usePages): the next one comes when its end is near. */
export function Pages({ pages, hue, dig, onYear, empty }) {
  useLanguage()
  const end = useRef(null)
  const { items, next, more, loading, failed } = pages
  const byItself = next && !loading && !failed && items.length < AHEAD * 48
  useEffect(() => {
    if (!byItself) return
    const eye = new IntersectionObserver(([seen]) => { if (seen.isIntersecting) more() }, { rootMargin: '700px' })
    eye.observe(end.current)
    return () => eye.disconnect()
  })
  // The music goes on through the pages: the next one is asked when the last record ends.
  const ended = usePlayer((s) => s.ended)
  const heard = useRef(ended)
  useEffect(() => { usePlayer.getState().extend(items) }, [items])
  useEffect(() => {
    if (ended === heard.current) return
    heard.current = ended
    const at = items.findIndex((r) => r.id === usePlayer.getState().record?.id)
    if (at >= 0 && items.length - at < SEARCHED && next && !loading) more()
  }, [ended, items, next, loading, more])
  return (
    <>
      <ul className="cards">{items.map((record) => <Card key={record.id} record={record} hue={hue} list={items} dig={dig} onYear={onYear} />)}</ul>
      <div ref={end} className="wall-end">
        {loading && <p role="status">{t('Loading…')}</p>}
        {failed && <p role="alert">{t('These records did not load.')} <button type="button" onClick={more}>{t('Retry')}</button></p>}
        {!loading && !failed && !items.length && <p>{empty}</p>}
        {next && !loading && !failed && !byItself && <button type="button" className="more" onClick={more}>{t('Show more')}</button>}
      </div>
    </>
  )
}
