import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import afterResize from '../lib/afterResize'
import { Icon, Miniature, Scan } from './Objects'
import { useCopy } from './words'
import Clips, { ListeningPanel } from './Clips'
import { extrasOf, listeningCut } from './playback'
import { Case, CDTracks } from './Case'
import { casePhotos, editionName, medium } from './edition'

function duration(value) {
  if (typeof value !== 'number') return value || ''
  return Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')
}

function Tracks({ item, state, showSide, select, listen, chosen, playback }) {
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
      const start = (sides || panel.querySelector('.dv-tabs')).getBoundingClientRect().bottom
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
      {item.tracks.map(track => {
        const id = track.edition_track_id
        const clip = item.trackVideos?.[id]
        const status = clip && chosen?.id === clip.id ? playback : undefined
        const action = status === 'playing' ? 'Pause' : status === 'failed' ? 'Try again' : 'Play'
        const suggestion = item.suggestedTrackVideos?.[id]
        const name = [track.printed, track.artist, track.title].filter(Boolean).join(' · ')
        return <div key={id} className="dv-cut">
          <button data-face={track.position?.[0] === state.side}
            disabled={!clip && (!track.position || !item.sides.length)}
            data-playback={status} aria-label={clip ? t(action) + ' · ' + name : undefined}
            aria-pressed={id === state.track} onClick={() => clip ? listen(clip, track) : select(track)}>
            <span className="dv-mono">{track.printed || '—'}</span>
            <span>{track.artist && <small>{track.artist} · </small>}{track.title || '—'}</span>
            <span className="dv-cut-action"><time>{duration(track.duration)}</time>
              {clip && (status === 'loading' || status === 'buffering' ? '…' : status === 'failed' ? '↻' :
                <Icon name={status === 'playing' ? 'pause' : 'video'} />)}
            </span>
          </button>
          {suggestion && <button className="dv-suggestion"
            title={suggestion.title} aria-label={t('Suggested video') + ' · ' + suggestion.title}
            onClick={() => listen(suggestion)}>
            {t('Suggestion')}<Icon name="video" />
          </button>}
        </div>
      })}
      {!item.tracks.length && <p>{t('The tracklist is unavailable.')}</p>}
    </div>
  </>
}

function Stage({ item, engine, state, update, inspect, setInspect, objectOnly, activateCut, playingId }) {
  const t = useCopy()
  const ref = useRef(null)
  const selection = useRef(state)
  const gesture = useRef(null)
  const activateRef = useRef(activateCut)
  useLayoutEffect(() => { activateRef.current = activateCut }, [activateCut])
  useLayoutEffect(() => { selection.current = state }, [state])
  const [status, set] = useState('idle')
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
      scene?.dispose()
      engine.current = null
      update(prev => ({ ...prev, pendingTap: false, open: prev.pendingTap || prev.open,
        spinning: false }))
      set('flat')
    }
    // The host has already chosen this object. Only debounce the web crate.
    const timer = setTimeout(async () => {
      set('pending')
      try {
        const [{ mountDiscogsViewer }, controls] = await Promise.all([
          import('#edition-scene'), import('camera-controls'),
        ])
        if (disposed) return
        if (!mountDiscogsViewer) return unavailable()
        const startOpen = selection.current.open
        scene = mountDiscogsViewer(slot, item, {
          cameraControlsModule: controls, onUnavailable: unavailable,
          startOpen,
          onActivate: next => activateRef.current(next),
          onChange: next => { if (!disposed && engine.current === scene) update(next) },
        })
        const ready = await scene.ready
        if (disposed || failed) { scene.dispose(); return }
        if (!ready) return unavailable()
        // Keep the side selected on the compact disc or during a slow load.
        const { side, track, open, pendingTap } = selection.current
        engine.current = scene
        if (track) scene.select(track)
        else if (side !== 'A' || (sleeved && open && !startOpen)) scene.showSide(side)
        // A selection may have opened a sleeve the visitor has since closed.
        if (sleeved && !open) scene.shelve()
        visibility()
        set('ready')
        if (pendingTap) scene.tap()
      } catch { unavailable() }
    }, objectOnly ? 0 : 60)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
      scene?.dispose()
      engine.current = null
      slot?.replaceChildren()
    }
  }, [item, engine, inspect, update, sleeved, objectOnly])

  function activate(fromObject = false) {
    if (fromObject && activateCut(state, true)) return
    if (engine.current) return engine.current.tap()
    if (status === 'flat') {
      update({ ...state, open: true, spinning: false })
    } else {
      // Remember one explicit tap on the preview without restarting the GPU.
      // Any later track or side choice takes precedence over that tap.
      update(prev => ({ ...prev, pendingTap: true }))
      setInspect(true)
    }
  }
  function startPreview(e) {
    // Capture on the stable stage. The preview button can be replaced by
    // the canvas between pointerdown and pointerup on a cold first tap.
    e.currentTarget.parentElement.setPointerCapture(e.pointerId)
    gesture.current = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
  }
  function movePreview(e) {
    const start = gesture.current
    if (start && (start.id !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 7))
      gesture.current = null
  }
  function endPreview(e) {
    movePreview(e)
    if (!gesture.current) return
    gesture.current = null
    activate(true)
  }
  function flip() {
    if (engine.current) return engine.current.flip()
    const opposite = item.sides[item.sides.indexOf(state.side) ^ 1]
    if (opposite) update({ ...state, side: opposite, track: null })
  }
  function shrink() {
    setInspect(false)
    set('idle')
    update(prev => ({ ...prev, pendingTap: false, spinning: false }))
  }
  const playable = state.open && listeningCut(item, state)
  const flat = status === 'flat'
  const listenAction = playable && playable.clip.id === playingId ? 'Pause' : 'Listen'
  const action = !inspect ? '3D' : sleeved && !state.open ? 'Slide out' :
    flat ? listenAction : state.spinning ? 'Stop spin' : 'Spin'
  const actionable = !flat || !state.open || !!playable
  const loading = inspect && (status === 'pending' || status === 'idle')
  const waiting = loading && state.pendingTap
  const cut = state.track && item.tracks.find(track => track.edition_track_id === state.track)
  const labelNote = side?.confidence === 'presentation'
    ? item.display.filter(entry => entry.scan).length === 1 ? t('Label side unknown') : t('Label order unconfirmed')
    : side?.paper && state.open ? t('Typeset label') : null
  return <section className="dv-stage" aria-label={item.title} data-render={status}>
    {item.payload ? <>
      <div className="dv-caption dv-mono">
        <span><i />{medium(item, t)}
          {state.open && (cut || side?.confidence === 'printed' || item.sides.length > 2) && <span className="dv-position">
            {cut?.printed || t('Side') + ' ' + state.side}
          </span>}
        </span>
        <span>{status === 'ready' ? '3D' : loading ? t('Loading') : t('Flat view')}</span>
        {inspect && <button className="dv-shrink" aria-label={t('Compact view')} onClick={shrink}>
          <Icon name="small" /></button>}
      </div>
      <div className="dv-object" onPointerMove={movePreview} onPointerUp={endPreview}
        onPointerCancel={() => { gesture.current = null }}>
        {status !== 'ready' && <button className="dv-placeholder" aria-label={t(playable ? listenAction : action)} disabled={waiting || !actionable}
          onPointerDown={startPreview} onClick={e => { if (!e.detail) activate(true) }}>
          <Miniature item={item} side={state.side} open={state.open} />
        </button>}
        <div className="dv-scene" ref={ref} aria-hidden="true" />
      </div>
      <div className="dv-stage-foot">
        <div className="dv-tools">
          {actionable && <button onClick={() => activate(flat)} disabled={waiting}>
            <Icon name={action === '3D' ? 'cube' : state.spinning ? 'stop' : action === 'Slide out' ? 'eject' : action === 'Listen' ? 'video' : action === 'Pause' ? 'pause' : 'spin'} />
            {waiting ? t('Loading') : action === '3D' ? action : t(action)}
          </button>}
          {inspect && item.sides.length > 1 && <button disabled={loading} onClick={flip}><Icon name="flip" />{t('Flip')}</button>}
          {sleeved && state.open && <button onClick={() => engine.current ? engine.current.shelve() :
            update({ ...state, pendingTap: false, open: false, spinning: false })}><Icon name="crate" />{t('Put away')}</button>}
        </div>
        <p>{status === 'ready' && <span className={labelNote ? 'dv-extra-hint' : undefined}>
          {t('Drag to rotate')}{labelNote && ' · '}
        </span>}{labelNote}</p>
      </div>
    </> : <div className="dv-unavailable">
      <Icon name="record" />
      <p>{item.physical ? t('No verified scans for this edition.') : item.raw.format === 'File'
        ? t('This is a digital edition.') : t('No physical preview for this format.')}</p>
    </div>}
  </section>
}

function motionAllowed() {
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export default function Record({ item, Player, objectOnly, picked }) {
  const engine = useRef(null)
  const t = useCopy()
  const [mode, setMode] = useState('tracks')
  // Explicit selection in the crate is a gesture. A link, reload, swipe or
  // Next opens the edition without requesting any third-party resources.
  const [first] = useState(() => picked ? listeningCut(item) : null)
  const controlRef = useRef(null)
  const [playback, report] = useState('loading')
  const [chosen, setChosen] = useState(first?.clip || null)
  const [inspect, setInspect] = useState(() => objectOnly || picked || !window.matchMedia?.('(max-width: 720px)').matches)
  const [state, update] = useState(() => ({
    side: first?.cut.position?.[0] || 'A', track: first?.cut.edition_track_id || null,
    open: objectOnly || picked || !item.payload?.assets.cover_front, spinning: false,
    pendingTap: !!first && motionAllowed(),
  }))
  function showSide(side) {
    if (engine.current) engine.current.showSide(side)
    else update({ ...state, side, track: null, pendingTap: false, open: true })
  }
  function select(track) {
    if (engine.current) engine.current.select(track.edition_track_id)
    else update({ ...state, side: track.position[0], track: track.edition_track_id, pendingTap: false, open: true })
  }
  function listen(clip, selectedCut, gesture) {
    // A repeat tap on a pending recording is still one request. Replacing the
    // frame loses the gesture and the archive toggle would pause a loading cut.
    if (clip.id === chosen?.id && (playback === 'loading' || playback === 'buffering' || playback === 'off')) {
      // A row still selects its groove after a side change. A gesture on
      // the physical disc already selected it and owns the camera.
      if (selectedCut && !gesture && (!state.open || selectedCut.edition_track_id !== state.track)) select(selectedCut)
      return
    }
    if (clip.id === chosen?.id && controlRef.current) {
      controlRef.current(playback === 'playing')
      // Pausing preserves the current inspection. Resuming from the row
      // explicitly brings that cut and its face back into view.
      if (playback === 'playing' || playback === 'native') return
    } else {
      report('loading')
      setChosen({ ...clip, request: (chosen?.request || 0) + 1 })
    }
    // Choosing a video by title can reveal a verified groove. Unbound
    // release videos and suggestions have no implicit track selection.
    const cut = selectedCut || item.tracks.find(track =>
      item.trackVideos?.[track.edition_track_id]?.id === clip.id)
    if (!cut) return
    setInspect(true)
    const spin = motionAllowed()
    if (engine.current) {
      // A groove emits the selected track synchronously. Reselecting it
      // would reset the listener's camera angle after a drag.
      if (gesture?.track !== cut.edition_track_id) engine.current.select(cut.edition_track_id)
      if (!gesture && !state.spinning && spin) engine.current.tap()
    } else {
      update(prev => ({ ...prev, open: true, track: cut.edition_track_id,
        side: cut.position[0], pendingTap: spin, spinning: false }))
    }
  }
  function activateCut(selection, preview = false) {
    if (!selection.open) return false
    const linked = listeningCut(item, selection)
    if (!linked) return false
    listen(linked.clip, linked.cut, preview ? null : selection)
    return true
  }
  const playingId = playback === 'playing' ? chosen?.id : null
  const photos = casePhotos(item)
  const gallery = item.gallery.filter(scan => !photos.includes(scan))
  const comparison = item.raw.package?.differences?.length > 0
  const tabs = [['tracks', 'Tracklist', comparison ? null : item.tracks.length]]
  const extras = extrasOf(item)
  if (extras.length) tabs.push(['extras', 'Extras', extras.length])
  if (gallery.length) tabs.push(['gallery', 'Gallery', gallery.length])
  return <div className="dv-detail" data-inspect={inspect}>
    {photos.length ? <Case {...{ photos, inspect, setInspect }} /> :
      <Stage {...{ item, engine, state, update, inspect, setInspect, objectOnly, activateCut, playingId }} />}
    {chosen && <ListeningPanel chosen={chosen} Player={Player} controlRef={controlRef} report={report} close={() => setChosen(null)} />}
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
          <Tracks {...{ item, state, showSide, select, listen, chosen, playback }} />)}
        {mode === 'extras' && <Clips {...{ extras, chosen, listen }} />}
        {mode === 'gallery' && <div className="dv-gallery">
          {gallery.map(scan => scan.role === 'label'
            ? <Miniature key={scan.key} item={item} scan={scan} />
            : <Scan alt={t('Artwork')} key={scan.key} src={scan.src} />)}
        </div>}
      </section>
    </article>
  </div>
}
