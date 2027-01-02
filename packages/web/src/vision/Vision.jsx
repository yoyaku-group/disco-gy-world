import { useEffect, useRef, useState } from 'react'
import { projectDiscogsEdition } from '#edition-object'
import afterResize from '../lib/afterResize'
import { useLanguage } from '../lib/words'
import { Icon, Miniature } from './Objects'
import { editionName } from './edition'
import { useCopy } from './words'
import Record from './Record'
import './vision.css'

async function read(path, signal) {
  const response = await fetch('/api/v1/' + path, { signal, credentials: 'omit' })
  if (!response.ok) throw new Error('Edition unavailable')
  return response.json()
}

async function crate(id, signal, objectOnly) {
  if (id === -1 || (objectOnly && !id)) throw new Error('Invalid release ID')
  // With a native host only the chosen edition crosses the wire. The host
  // keeps its own library order, filters, navigation and private notes.
  let rows = []
  if (!objectOnly) {
    try { rows = (await read('vision', signal)).items }
    catch (error) {
      // An unavailable crate does not invalidate a direct pressing link.
      if (!id || signal.aborted) throw error
    }
  }
  if (id && !rows.some(r => r.release_id === id)) {
    const found = await read('releases/' + id + '/viewer', signal)
    if (found.release_id !== id) throw new Error('Unmatched edition')
    rows.unshift(found)
  }
  const seen = new Set()
  const entries = rows.flatMap(raw => {
    if (seen.has(raw.release_id)) throw new Error('Duplicate pressing')
    seen.add(raw.release_id)
    const item = projectDiscogsEdition(raw)
    return item ? [{ ...item, raw }] : []
  })
  // An older client can reject a newer schema. Never replace a requested
  // pressing with the first compatible record in the crate.
  if (id && !entries.some(entry => entry.id === id)) throw new Error('Unsupported pressing')
  return entries
}

function Brand() {
  return <span className="dv-brand">
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 40 40" fill="none" stroke="currentColor">
      {[0, 45, 90, 135].map(d => <ellipse key={d} cx="20" cy="20" rx="8" ry="18" transform={'rotate(' + d + ' 20 20)'} />)}
      <circle cx="20" cy="20" r="2" fill="currentColor" />
    </svg>
    DiscoVision <span className="dv-mono">Disco World</span>
  </span>
}

function Shelf({ rows, item, pick, grid }) {
  const t = useCopy()
  const selected = useRef(null)
  const strip = useRef(null)
  const [capacity, setCapacity] = useState(1)
  useEffect(() => {
    if (grid || !strip.current || !window.ResizeObserver) return
    const el = strip.current
    return afterResize([el], () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0
      const width = el.firstElementChild?.offsetWidth
      if (width) setCapacity(Math.max(1, Math.floor((el.clientWidth + gap) / (width + gap))))
    })
  }, [grid])
  useEffect(() => { selected.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [item])
  const first = Math.max(0, Math.min(rows.length - capacity, rows.indexOf(item) - Math.floor(capacity / 2)))
  const visible = grid ? rows : rows.slice(first, first + capacity)
  return <div ref={strip} className={grid ? 'dv-grid' : 'dv-strip'}>
    {visible.map(entry => <button key={entry.id} aria-current={entry === item}
      ref={entry === item ? selected : undefined} onClick={() => pick(entry)}
      aria-label={[entry.title, entry.artist, editionName(entry, t)].join(' · ')}
      title={[entry.title, entry.artist, editionName(entry, t)].join(' · ')}>
      <Miniature item={entry} crate={!grid} />
      {grid && <><b>{entry.title}</b><span>{entry.artist}</span>
        <span className="dv-mono">{[entry.raw.year, entry.catalogue].filter(Boolean).join(' · ')}</span>
        <span className="dv-mono">{editionName(entry, t)}</span></>}
    </button>)}
  </div>
}

export default function Vision({ releaseId, close, Player, objectOnly = false }) {
  const t = useCopy()
  const [language] = useLanguage()
  const [rows, setRows] = useState()
  const [position, setPosition] = useState(0)
  const [selection, select] = useState(null)
  const [attempt, retry] = useState(0)
  const [grid, setGrid] = useState(false)
  const [full, setFull] = useState(false)
  const host = useRef(null)
  const item = rows?.[position]
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const load = () => crate(releaseId, signal, objectOnly).then(items => {
      if (signal.aborted) return
      select(null)
      setPosition(Math.max(0, items.findIndex(it => it.id === releaseId)))
      setRows(items)
    }).catch(() => { if (!signal.aborted) setRows(null) })
    // Let a superseded sheet be discarded. A WKWebView that hasn't painted
    // its first frame yet still needs the metadata to render the object.
    const timer = objectOnly ? setTimeout(load, 16) : null
    if (!objectOnly) load()
    return () => {
      if (timer !== null) clearTimeout(timer)
      controller.abort()
    }
  }, [releaseId, attempt, objectOnly])

  useEffect(() => {
    if (close || !item) return
    const url = new URL(location.href)
    url.searchParams.set('release_id', item.id)
    history.replaceState(null, '', url)
    document.title = item.artist + ' · ' + item.title + ' · ' + editionName(item, t) + ' · DiscoVision'
    document.documentElement.lang = language
  }, [close, item, language, t])

  const size = rows?.length || 0
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    const keys = event => {
      if (grid || size < 2 || event.altKey || event.ctrlKey || event.metaKey ||
        !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      select(null)
      setPosition(p => (size + p + (event.key === 'ArrowLeft' ? -1 : 1)) % size)
    }
    document.addEventListener('fullscreenchange', sync)
    window.addEventListener('keydown', keys, true)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      window.removeEventListener('keydown', keys, true)
    }
  }, [grid, size])
  function pick(entry) {
    select(previous => ({ id: entry.id, key: (previous?.key || 0) + 1 }))
    setPosition(rows.indexOf(entry))
    setGrid(false)
  }
  function step(delta) {
    select(null)
    setPosition(p => (size + p + delta) % size)
  }
  return <main className="dv" ref={host} lang={language} data-object-only={objectOnly}>
    {!objectOnly && <header className="dv-head">
      <Brand />
      <nav>
        <button aria-pressed={!grid} onClick={() => setGrid(false)}><Icon name="crate" />{t('Crate')}</button>
        <button aria-pressed={grid} onClick={() => { select(null); setGrid(true) }}><Icon name="grid" />{t('Grid')}</button>
      </nav>
      <div>
        {!close && document.fullscreenEnabled && <button aria-label={t(full ? 'Exit full screen' : 'Full screen')}
          onClick={() => (full ? document.exitFullscreen() : host.current.requestFullscreen()).catch(() => {})}>
          <Icon name={full ? 'small' : 'full'} /></button>}
        {close && <button aria-label={t('Close')} onClick={close}><Icon name="close" /></button>}
      </div>
    </header>}
    {!item ? <div className="dv-unavailable" role="status">
      <p>{t(rows === null ? 'This edition could not be loaded.' : rows ? 'No records in this crate.' : 'Loading')}</p>
      {rows === null && <button onClick={() => retry(v => v + 1)}>{t('Try again')}</button>}
    </div> : grid ? <Shelf {...{ rows, item, pick, grid }} />
      : <Record item={item} key={item.id + '-' + (selection?.key || 0)} Player={Player}
          picked={selection?.id === item.id} objectOnly={objectOnly} />}
    {!objectOnly && item && !grid && <footer>
      <span className="dv-counter dv-mono"><strong>{String(position + 1).padStart(2, '0')}</strong>
        <span> / </span>{String(size).padStart(2, '0')}</span>
      <Shelf {...{ rows, item, pick, grid }} />
      <div className="dv-nav">
          <button disabled={size < 2} onClick={() => step(-1)}
          aria-label={t('Previous')}><Icon name="back" /></button>
          <button disabled={size < 2} onClick={() => step(1)}
          aria-label={t('Next')}>{t('Next')} <Icon name="next" /></button>
      </div>
    </footer>}
  </main>
}
