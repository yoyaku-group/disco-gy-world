// The records as a wall of pictures: a tap on one plays it, a tap on its title opens its sheet.
import { useEffect, useRef, useState } from 'react'
import { t, useLanguage } from '../lib/words'
import { PauseIcon, PlayIcon } from '../player/icons'
import usePlayer, { toggle } from './player'

const SEARCHED = 480 // records without sound in a row, then the music stops
const AHEAD = 5 // pages that come by themselves, then a button: the foot of the page stays in reach
const AGAIN = 3 // times a refused picture is asked for once more

/** The picture over a drawn record, which stays in sight while it comes, or when there is none. */
export function Picture({ record, eager = false }) {
  // A picture that the server never made may be refused while it makes the others: ask again.
  const [missed, setMissed] = useState({})
  const { times = 0, waiting = false } = missed.picture === record.picture ? missed : {}
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setMissed((m) => ({ ...m, waiting: false })), 2000 * times + Math.random() * 1000)
    return () => clearTimeout(timer)
  }, [waiting, times])
  return (
    <span className="picture" style={{ '--turn': `${(record.id * 47) % 360}deg` }} aria-hidden="true">
      <i />
      {record.picture && !waiting && times <= AGAIN && (
        <img key={times} src={record.picture} alt="" width="400" height="400" decoding="async" loading={eager ? 'eager' : 'lazy'} onError={() => setMissed({ picture: record.picture, times: times + 1, waiting: times < AGAIN })} />
      )}
    </span>
  )
}

export function Tile({ record, list, open, eager }) {
  const status = usePlayer((s) => (s.record?.id === record.id ? s.status : null))
  const gone = usePlayer((s) => s.gone)
  const first = record.tracks.find(({ video }) => !gone[video])
  const press = () => {
    if (!first) open(record)
    else if (status === 'playing' || status === 'paused') toggle()
    else usePlayer.getState().play(record, first, list)
  }
  const does = first ? t(status === 'playing' ? 'Pause {title}' : 'Play {title}', { title: record.title }) : record.title
  return (
    <li className="tile" data-on={status ?? undefined} data-silent={first ? undefined : ''}>
      <button type="button" className="tile-picture" aria-label={does} onClick={press}>
        <Picture record={record} eager={eager} />
        {first && <span className="tile-sign">{status === 'playing' ? <PauseIcon /> : <PlayIcon />}</span>}
      </button>
      <div className="tile-words">
        <button type="button" onClick={() => open(record)}>{record.title}</button>
        <span>{record.artist}</span>
        <small>{[record.label, record.note].filter(Boolean).join(' · ')}</small>
      </div>
      {record.forSale && <span className="tile-sale">{t('In stock')}</span>}
    </li>
  )
}

export function Tiles({ items, open }) {
  return <ul className="tiles">{items.map((record, i) => <Tile key={record.id} record={record} list={items} open={open} eager={i < 12} />)}</ul>
}

/** Pages of the archive (usePages): the next one comes when its end is near. */
export function Pages({ pages, open, empty }) {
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
      <Tiles items={items} open={open} />
      <div ref={end} className="wall-end">
        {loading && <p role="status">{t('Loading…')}</p>}
        {failed && <p role="alert">{t('These records did not load.')} <button type="button" onClick={more}>{t('Retry')}</button></p>}
        {!loading && !failed && !items.length && <p>{empty}</p>}
        {next && !loading && !failed && !byItself && <button type="button" className="more" onClick={more}>{t('Show more')}</button>}
      </div>
    </>
  )
}
