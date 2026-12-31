import { useEffect, useRef, useState } from 'react'
import afterResize from '../lib/afterResize'
import { Icon, Miniature, Scan } from './Objects'
import { useCopy } from './words'
import Clips from './Clips'
import { Case, CDTracks } from './Case'
import { casePhotos, editionName, medium } from './edition'

function duration(value) {
  if (typeof value !== 'number') return value || ''
  return Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')
}

function Tracks({ item, state, showSide, select }) {
  const t = useCopy()
  const list = useRef(null)
  const previousSide = useRef('A')
  useEffect(() => {
    // Keep the title visible when opening a record. Turning it can reveal
    // the first cut on the new face without selecting that cut.
    const turned = previousSide.current !== state.side
    previousSide.current = state.side
    if (!turned && !state.track) return
    const row = list.current.querySelector(state.track ? '[aria-pressed=true]' : '[data-face=true]')
    if (!row) return
    const panel = row.closest('.dv-info')
    const sides = panel.querySelector('.dv-sides')
    const reveal = () => {
      // The sticky face buttons can cover a row that the browser still
      // considers in view. Move only this panel, never the hosting page.
      const { top, bottom } = row.getBoundingClientRect()
      const start = sides.getBoundingClientRect().bottom
      const end = panel.getBoundingClientRect().bottom
      if (top < start) panel.scrollTop += Math.floor(top - start)
      else if (bottom > end) panel.scrollTop += Math.ceil(bottom - end)
    }
    reveal()
    // The host can resize its sheet without resizing the tracklist itself.
    // Leave manual scrolling alone between changes in the available space.
    if (typeof ResizeObserver !== 'undefined') return afterResize([panel], reveal)
  }, [state.track, state.side])
  return <>
    {item.sides.length > 0 && <div className="dv-sides" role="group" aria-label={t('Sides')}>
      {item.sides.map((letter, i) => <button key={letter} aria-pressed={state.side === letter}
        aria-label={t('Side') + ' ' + letter} className={i % 2 === 0 ? 'dv-first' : undefined}
        onClick={() => showSide(letter)}>{letter}</button>)}
    </div>}
    <div ref={list} className="dv-tracks">
      {item.tracks.map(track => <button key={track.edition_track_id}
        data-face={track.position?.[0] === state.side} disabled={!track.position || !item.sides.length}
        aria-pressed={track.edition_track_id === state.track} onClick={() => select(track)}>
        <span className="dv-mono">{track.printed || '—'}</span>
        <span>{track.artist && <small>{track.artist} · </small>}{track.title || '—'}</span>
        <time>{duration(track.duration)}</time>
      </button>)}
      {!item.tracks.length && <p>{t('The tracklist is unavailable.')}</p>}
    </div>
  </>
}

function Stage({ item, engine, state, update, inspect, setInspect }) {
  const t = useCopy()
  const ref = useRef(null)
  const selection = useRef(state)
  useEffect(() => { selection.current = state }, [state])
  const [status, set] = useState('idle')
  const [start, setStart] = useState(false)
  const sleeved = !!item.payload?.assets.cover_front
  const side = item.display.find(entry => entry.side === state.side) || item.display[0]
  useEffect(() => {
    if (!item.payload || !inspect) return
    const slot = ref.current
    let disposed = false
    let scene
    let failed = false
    const visibility = () => engine.current?.setActive(!document.hidden)
    const unavailable = () => {
      if (disposed || failed) return
      failed = true
      const initialTap = start && !engine.current
      scene?.dispose()
      engine.current = null
      update(prev => ({ ...prev, open: initialTap || prev.open, spinning: initialTap || prev.spinning }))
      set('flat')
    }
    const timer = setTimeout(async () => {
      set('pending')
      try {
        const [{ mountDiscogsViewer }, controls] = await Promise.all([
          import('#edition-scene'), import('camera-controls'),
        ])
        if (disposed) return
        if (!mountDiscogsViewer) return unavailable()
        scene = mountDiscogsViewer(slot, item, {
          cameraControlsModule: controls, onUnavailable: unavailable,
          onChange: next => { if (!disposed && engine.current === scene) update(next) },
        })
        const ready = await scene.ready
        if (disposed || failed) { scene.dispose(); return }
        if (!ready) return unavailable()
        // Keep the side selected on the compact disc or during a slow load.
        const { side, track, open } = selection.current
        engine.current = scene
        if (track) scene.select(track)
        else if (side !== 'A' || (sleeved && open)) scene.showSide(side)
        visibility()
        set('ready')
        if (start) scene.tap()
      } catch { unavailable() }
    }, 60)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
      scene?.dispose()
      engine.current = null
      slot?.replaceChildren()
    }
  }, [item, engine, inspect, update, start, sleeved])

  function activate() {
    if (!inspect) {
      setStart(true)
      setInspect(true)
    } else if (status === 'flat') {
      update({ ...state, open: true, spinning: !state.spinning })
    } else engine.current?.tap()
  }
  function flip() {
    if (engine.current) return engine.current.flip()
    const opposite = item.sides[item.sides.indexOf(state.side) ^ 1]
    if (opposite) update({ ...state, side: opposite, track: null })
  }
  function shrink() {
    setInspect(false)
    setStart(false)
    set('idle')
    update(prev => ({ ...prev, spinning: false }))
  }
  const action = !inspect ? 'Inspect in 3D' : sleeved && !state.open ? 'Slide out' : state.spinning ? 'Stop spin' : 'Spin'
  const loading = inspect && (status === 'pending' || status === 'idle')
  return <section className="dv-stage" aria-label={item.title} data-render={status}>
    {item.payload ? <>
      <div className="dv-caption dv-mono">
        <span><i />{medium(item, t)}</span>
        <span>{status === 'flat' ? t('Flat view') : loading ? t('Loading') : '3D'}</span>
        {inspect && <button className="dv-shrink" aria-label={t('Compact view')} onClick={shrink}>
          <Icon name="small" /></button>}
      </div>
      <div className="dv-object">
        {status !== 'ready' && <button className="dv-placeholder" aria-label={t(action)} disabled={loading} onClick={activate}>
          <Miniature item={item} side={state.side} open={state.open} spinning={state.spinning} />
        </button>}
        <div className="dv-scene" ref={ref} aria-hidden="true" />
      </div>
      <div className="dv-stage-foot">
        <div className="dv-tools">
          <button onClick={activate} disabled={loading}><Icon name={state.spinning ? 'stop' : action === 'Slide out' ? 'eject' : 'spin'} />{t(action)}</button>
          {inspect && item.sides.length > 0 && <button disabled={loading} onClick={flip}><Icon name="flip" />{t('Flip')}</button>}
          {sleeved && state.open && <button onClick={() => engine.current ? engine.current.shelve() :
            update({ ...state, open: false, spinning: false })}><Icon name="crate" />{t('Put away')}</button>}
        </div>
        <p>{side?.confidence === 'presentation' ? t('Label order unconfirmed') :
          side?.confidence === 'missing' && state.open ? t('No verified label') : status === 'ready' ? t('Drag to rotate') : ''}</p>
      </div>
    </> : <div className="dv-unavailable">
      <Icon name="record" />
      <p>{item.physical ? t('No verified scans for this edition.') : item.raw.format === 'File'
        ? t('This is a digital edition.') : t('No physical preview for this format.')}</p>
    </div>}
  </section>
}

export default function Record({ item, play, objectOnly }) {
  const engine = useRef(null)
  const t = useCopy()
  const [mode, setMode] = useState('tracks')
  // Opening the native inspection sheet is already an explicit opt-in.
  const [inspect, setInspect] = useState(() => objectOnly || !window.matchMedia?.('(max-width: 720px)').matches)
  const [state, update] = useState({ side: 'A', track: null, open: !item.payload?.assets.cover_front, spinning: false })
  function showSide(side) {
    if (engine.current) engine.current.showSide(side)
    else update({ ...state, side, track: null, open: true })
  }
  function select(track) {
    if (engine.current) engine.current.select(track.edition_track_id)
    else update({ ...state, side: track.position[0], track: track.edition_track_id, open: true })
  }
  const photos = casePhotos(item)
  const gallery = item.gallery.filter(scan => !photos.includes(scan))
  const comparison = item.raw.package?.differences?.length > 0
  const tabs = [['tracks', 'Tracklist', comparison ? null : item.tracks.length]]
  if (item.videos.length) tabs.push(['videos', 'Edition videos', item.videos.length])
  if (gallery.length) tabs.push(['gallery', 'Gallery', gallery.length])
  return <div className="dv-detail" data-inspect={inspect}>
    {photos.length ? <Case {...{ photos, inspect, setInspect }} /> :
      <Stage {...{ item, engine, state, update, inspect, setInspect }} />}
    <article className="dv-info">
      <header>
        <p className="dv-mono dv-edition"><span>{[item.raw.country, item.raw.year, item.catalogue].filter(Boolean).join(' / ')}</span>
          <span>{editionName(item, t)}</span></p>
        <h1>{item.title}</h1>
        <p className="dv-artist">{item.artist}</p>
        <p>{item.raw.label}</p>
      </header>
      <nav className="dv-tabs">
        {tabs.map(([key, title, n]) => <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
          {t(title)} {n !== null && <span className="dv-mono">{n}</span>}
        </button>)}
      </nav>
      <section className="dv-list" key={mode}>
        {mode === 'tracks' && (photos.length ? <CDTracks item={item} /> :
          <Tracks {...{ item, state, showSide, select }} />)}
        {mode === 'videos' && <Clips item={item} play={play} />}
        {mode === 'gallery' && <div className="dv-gallery">
          {gallery.map(scan => scan.role === 'label'
            ? <Miniature key={scan.key} item={item} scan={scan} />
            : <Scan alt={t('Artwork')} key={scan.key} src={scan.src} />)}
        </div>}
      </section>
      <a className="dv-credit" href={'https://www.discogs.com/release/' + item.id}
        rel="noreferrer" target="_blank">Data provided by Discogs <span>↗</span></a>
    </article>
  </div>
}
