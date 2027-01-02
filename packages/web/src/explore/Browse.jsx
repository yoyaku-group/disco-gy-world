import { useEffect, useRef, useState } from 'react'
import { count, firstLanguage, t, useLanguage } from '../lib/words'
import useStore from '../stores/useStore'
import usePlayerStore from '../stores/usePlayerStore'
import RecordRow from '../shop/RecordRow'
import Video from './Video'
import Picture from '../time/Picture'
import { countryName } from '../time/countries'
import { formatName } from '../time/formats'
import { labelOf, pictureOf } from '../time/records'
import { PlayIcon } from '../player/icons'

function playClip(clip) {
  const player = usePlayerStore.getState()
  if (player.youtube === 'no') player.ask()
  else player.playVideo({ video: clip.id, title: clip.title, section: 'browse' })
}

function VisionButton({ releaseId }) {
  const [scene, setScene] = useState(null)
  async function inspect() {
    setScene({ loading: true })
    try { setScene(await import('../vision/VisionDialog')) }
    catch { setScene({ failed: true }) }
  }
  const VisionDialog = scene?.default
  return <>
    <button className="link" aria-haspopup="dialog" disabled={scene?.loading} onClick={inspect}>DiscoVision 3D</button>
    {scene?.failed && <span role="status">{t('This edition could not be loaded.')}</span>}
    {VisionDialog && <VisionDialog releaseId={releaseId} close={() => setScene(null)} />}
  </>
}

function useResult(path) {
  const [result, set] = useState({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/v1/' + path, { signal: controller.signal })
        if (!response.ok) throw Error()
        const data = await response.json()
        if (!controller.signal.aborted) set({ path, data })
      } catch {
        if (!controller.signal.aborted) set({ path, failed: true })
      }
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [path, attempt])
  if (path !== result.path) return { waiting: !!path, status: path && <p role="status">…</p> }
  if (result.failed) return { status: <button className="link" onClick={() => { set({}); retry(attempt + 1) }}>{t('Retry')}</button> }
  return result
}

const params = (fields) => new URLSearchParams(Object.entries(fields).filter(([, value]) => value)).toString()

function Timeline({ page, update }) {
  const genres = useStore((s) => s.map?.genres)
  const { genre, from, to } = page
  const narrowed = page.q || page.master || page.mode === 'available' // the line of the years is then not about this list
  const { data, status, waiting } = useResult('timeline?' + params({ genre, year_min: from, year_max: to }))
  const years = Object.keys(data?.years ?? {}).map(Number).filter(Boolean)
  const names = new Map([...(genres ?? []), ...(data?.extra ?? [])].map((g) => [g.slug, g.name]))
  if (genre && !names.has(genre)) names.set(genre, genre)
  const max = Math.max(1, ...years.map((y) => data.years[y]))
  const bounds = (key, value) => {
    const next = { from, to, [key]: Number(value) || undefined }
    if (next.from > next.to) next[key === 'from' ? 'to' : 'from'] = Number(value)
    update(next)
  }
  return <>
    <div className="bounds explore-genre">
      <select aria-label={t('Genre')} value={genre || ''} onChange={(e) => update({ genre: e.target.value })}>
        <option value="">{t('All genres')}</option>
        {[...names].sort((a,b) => a[1].localeCompare(b[1])).map(([slug, name]) =>
          <option key={slug} value={slug}>{name} · {data ? count(data.genres[slug] || 0) : '…'}</option>)}
      </select>
      <VisionButton />
    </div>
    {!waiting && status}
    {/* Drawn before its numbers arrive, and without them: what is under it does not move, and the years can always be changed. */}
    <div className="years" aria-hidden="true">
      {years.map((year) => <i key={year} data-in={year >= (from || 0) && year <= (to || 2100)}
        style={{ height: Math.max(2, 100 * Math.sqrt(data.years[year] / max)) + '%' }} />)}
    </div>
    <div className="bounds">
      {['from','to'].map((key) => <label key={key}>{t(key === 'from' ? 'From' : 'To')}
        <select value={page[key] || ''} onChange={(e) => bounds(key, e.target.value)}>
          <option value="">—</option>
          {[...new Set([...years, page[key]].filter(Boolean))].sort((a,b) => b-a).map((y) =>
            <option key={y}>{y}</option>)}
        </select>
      </label>)}
      <button className="link" onClick={() => update({ from: null, to: null })}>{t('All years')}</button>
    </div>
    <div className="decades">
      {[1960,1970,1980,1990,2000,2010,2020].map((year) =>
        <button key={year} aria-pressed={year === from && to === year+9}
          onClick={() => update({ from: year, to: year+9 })}>{t('{year}s', { year })}</button>)}
    </div>
    <p className="soft">{!narrowed && <>{data ? count(Object.entries(data.years).reduce((sum, [y,n]) =>
      sum + (+y >= (from || 0) && +y <= (to || 2100) ? n : 0), 0)) : '…'} {t('editions in this period')}{' · '}</>}
      <a href={'/time.html?' + params({ g: genre, y: from })}>{t('All years, full screen')}</a></p>
  </>
}

/** The record as one sees it; a tap plays its first video that works here. */
function EditionPicture({ item, eager }) {
  const gone = usePlayerStore((s) => s.gone)
  const clip = item.videos.find(({ id }) => !gone[id])
  const picture = <Picture eager={eager} record={{ id: item.id, picture: pictureOf(item.videos.map(({ id }) => id)) }} />
  if (!clip) return <span className="ed-picture">{picture}</span>
  return <button className="ed-picture" aria-label={t('Play {title}', { title: item.title })} onClick={() => playClip(clip)}>
    {picture}<span className="ed-play"><PlayIcon /></span>
  </button>
}

function Edition({ item, update, detail = false, eager = false }) {
  const gone = usePlayerStore((s) => s.gone)
  const name = <><time>{item.year || '—'}</time><span><b>{item.title}</b><br />{item.artist}</span></>
  // The row of a record of the shop has its own picture.
  const pictured = detail || !item.shop
  return <article className={pictured ? 'edition pictured' : 'edition'} data-detail={detail || undefined}>
    {pictured && <EditionPicture item={item} eager={eager || detail} />}
    <div className="ed-words">
    {detail ? <h2 className="ed-title">{name}</h2> : <button className="ed-title" onClick={() => update({ release: item.id })}>{name}</button>}
    <p className="soft">{[labelOf(item.label), item.catno !== 'none' && item.catno, countryName(item.country, firstLanguage()), formatName(item.format)].filter(Boolean).join(' · ')}</p>
    {detail && item.format === 'Vinyl' && <VisionButton releaseId={item.id} />}
    {item.shop && <RecordRow record={item.shop} />}
    {item.videos.slice(0, detail ? undefined : 1).map((clip,i) =>
      <button className="ed-track" key={clip.id+i} disabled={gone[clip.id]} onClick={() => playClip(clip)}>
        {gone[clip.id] ? '×' : '▶'} {clip.title || item.title}
      </button>)}
    {detail && <>
      <p>{item.styles.join(' · ')}</p>
      {item.pressings > 1 && <button className="link" onClick={() => update({ master: item.master, release: null,
        from: null, to: null, genre: '', q: '', mode: '' })}>{t('{n} pressings', { n: count(item.pressings) })} · {item.first_year}</button>}
      <a className="link" href={`https://www.discogs.com/release/${item.id}`} target="_blank" rel="noreferrer">Discogs ↗</a>
    </>}
    </div>
  </article>
}

function Results({ path, update, hidden, widen }) {
  const [cursor, setCursor] = useState('')
  const [previous, setPrevious] = useState([])
  const { data, status, waiting } = useResult(hidden ? null : path + (cursor ? '&cursor=' + cursor : ''))
  if (hidden) return null
  return <>
    {[...previous, ...(data?.items || [])].map((item, i) => <Edition key={item.id} item={item} update={update} eager={i < 6} />)}
    {waiting && !previous.length ? <div className="ed-wait">{status}</div> : status}
    {/* It stays while more records come: a keyboard keeps its place. */}
    {(data?.next || (waiting && !!previous.length)) && <button className="link" aria-disabled={waiting || undefined} onClick={() => {
      if (waiting) return
      setPrevious([...previous, ...data.items])
      setCursor(data.next)
    }}>{t('Show more')}</button>}
    {data && !previous.length && !data.items.length && <>
      <p role="status">{t('No results')}</p>
      {widen && <button className="link" onClick={widen}>{t('Search everywhere')}</button>}
    </>}
  </>
}

function Details({ id, update }) {
  const { data, status } = useResult('releases/' + id)
  const related = useResult('recommendations?release_id=' + id)
  return <>
    <button className="link" onClick={() => update({ release: null })}>← {t('Browse')}</button>
    {status}
    {data && <Edition item={data} detail update={update} />}
    {related.status}
    {!!related.data?.items?.length && <h3>{t('Related records')}</h3>}
    {related.data?.items.map((item) => <Edition key={item.id} item={item} update={update} />)}
  </>
}

export default function Browse({ page }) {
  useLanguage()
  const everywhere = useRef(null)
  const update = (patch) => useStore.getState().openPage({ ...page, ...patch })
  const { genre, from, to, q, master, release } = page
  // Until the visitor chooses: what can be heard, each with its picture. A search or the pressings of a record look everywhere.
  const mode = page.mode || (q || master ? 'all' : 'listen')
  const path = 'releases?' + params({ genre, year_min: from, year_max: to, q, mode: mode !== 'all' && mode, master, sort: q && 'best' })
  // Words that find nothing in a genre, in some years or in what is on sale may be elsewhere.
  const widen = q && (genre || from || to || master || mode !== 'all')
    ? () => {
      update({ genre: '', from: null, to: null, master: null, mode: 'all' })
      everywhere.current?.focus() // the button goes away: a keyboard goes on from what is now chosen
    } : null
  return <div className="explore">
    <Video section="browse" />
    {release ? <Details id={release} update={update} /> : <>
      {master && <button className="link" onClick={() => update({ master: null })}>← {t('All editions')}</button>}
      <Timeline page={page} update={update} />
      <input type="search" aria-label={t('Search')} placeholder={t('Artist, title, label or reference')}
        maxLength={300} value={q || ''} onChange={(e) => update({ q: e.target.value })} />
      <div className="modes">
        {[['listen','Listen'],['available','In stock'],['all','All editions']].map(([value,label]) =>
          <button key={value} ref={value === 'all' ? everywhere : null} aria-pressed={mode === value} onClick={() => update({ mode: value })}>{t(label)}</button>)}
      </div>
    </>}
    <Results key={path} path={path} update={update} hidden={!!release} widen={widen} />
  </div>
}
