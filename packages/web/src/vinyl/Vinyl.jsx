import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clock, share } from '../player/clock'
import { t, useLanguage } from '../lib/words'
import usePlayerStore from '../stores/usePlayerStore'
import { faceOf, labelOf, sceneOf, sidesOf, unplaced } from './pressing'
import './vinyl.css'

function Paper({ side, url, sku }) {
  const [failed, setFailed] = useState(null)
  return (
    <span className="vinyl-paper" aria-hidden="true">
      <b>{side}</b><small>{sku}</small>
      {url && failed !== url && <img alt="" src={url} draggable="false" onError={() => setFailed(url)} />}
    </span>
  )
}

// Only the expanded object owns a WebGL context. The same full-size label
// remains useful while loading, on a missing edition or after context loss.
function Inspection({ edition, face, sides, current, running, select, turn, children }) {
  const item = useMemo(() => sceneOf(edition), [edition])
  const host = useRef(null)
  const scene = useRef(null)
  const selection = useRef(null)
  const last = useRef(null)
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    selection.current = { sides, select, turn }
  }, [sides, select, turn])
  useEffect(() => {
    if (!item) return
    const slot = host.current
    let disposed = false
    let viewer
    const visibility = () => scene.current?.setActive(!document.hidden)
    function release() {
      const current = viewer
      scene.current = null
      viewer = null
      current?.dispose()
    }
    function unavailable() {
      if (disposed) return
      release()
      setReady(false)
      slot.replaceChildren()
    }
    async function mount() {
      const [{ mountDiscogsViewer }, controls] = await Promise.all([
        import('#edition-scene'), import('camera-controls'),
      ])
      if (!mountDiscogsViewer || disposed) return
      viewer = mountDiscogsViewer(slot, item, {
        cameraControlsModule: controls, startOpen: true, onUnavailable: unavailable,
        onChange(next) {
          if (disposed || !scene.current) return
          const changed = last.current?.side !== next.side
          last.current = next
          if (changed) selection.current.turn(next.side)
        },
        onActivate(next) {
          if (disposed || !scene.current || !next.open || !next.track) return false
          const track = item.tracks.find(t => t.edition_track_id === next.track)
          const row = selection.current.sides[next.side]?.find(r => r.position === track?.position)
          if (row?.k == null) return false
          selection.current.select(row.k)
          return true
        },
      })
      if (!await viewer.ready || disposed || !viewer) { release(); return }
      scene.current = viewer
      last.current = { side: 'A', track: null }
      visibility()
      setReady(true)
    }
    mount().catch(unavailable)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', visibility)
      release()
      slot.replaceChildren()
    }
  }, [item])
  useEffect(() => {
    if (!ready || !scene.current) return
    const row = sides[face]?.find(r => r.k === current)
    const track = row && item.tracks.find(t => t.position === row.position)
    if (track && track.edition_track_id !== last.current.track) scene.current.select(track.edition_track_id)
    else if (face && face !== last.current.side) scene.current.showSide(face)
  }, [item, ready, face, sides, current])
  useEffect(() => {
    if (!ready || !scene.current || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    if (running !== !!last.current.spinning) scene.current.tap()
  }, [ready, running])
  return <>
    {!ready && children}
    <div className="vinyl-scene" ref={host} data-live={ready} aria-hidden="true" />
  </>
}

function ExpandIcon() {
  return <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.7" aria-hidden="true"><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5" /></svg>
}

function Transport({ sku, running }) {
  const track = usePlayerStore((s) => s.current?.sku === sku && s.tracks[sku]?.list[s.current.k])
  const time = usePlayerStore((s) => s.time)
  const length = usePlayerStore((s) => s.length)
  if (!track) return null
  return (
    <button className="vinyl-now" type="button" onClick={() => usePlayerStore.getState().toggle()}>
      <span>{running ? 'Ⅱ' : '▶'}</span><strong>{track.title}</strong><span>{clock(time)}</span>
      <span className="vinyl-progress"><i style={{ width: share(time, length) + '%' }} /></span>
    </button>
  )
}

function Expanded({ record, close, children, rows, current, running, select }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="vinyl-dialog" aria-label={record.title}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === ref.current) close() }}>
      <div className="vinyl-body">
        <div className="vinyl-stage">
          <button type="button" className="vinyl-close" aria-label={t('Close')} onClick={close}>×</button>
          {children}
        </div>
        <div className="vinyl-notes">
          <small>{[record.sku, record.format, record.year].filter(Boolean).join(' · ')}</small>
          <h2>{record.title}</h2>
          <p>{record.artists.join(', ')}</p>
          <ol>
            {rows.map((row, i) => (
              <li key={row.k == null ? [row.position, i].join(':') : record.sku + '/' + row.k}>
                <button type="button" data-position={row.position} disabled={row.k == null} aria-current={row.k === current || undefined}
                  onClick={() => select(row.k)}>
                  <b>{row.position || '–'}</b><span>{row.title}</span>
                  <span>{row.k == null ? t('No excerpt') : running && row.k === current ? 'Ⅱ' : '▶'}</span>
                </button>
              </li>
            ))}
          </ol>
          <Transport sku={record.sku} running={running} />
        </div>
      </div>
    </dialog>
  )
}

/** `edition` and `again` come from useEdition. Not mounted for a record that the shop shows flat. */
export default function Vinyl({ record, desktop, edition, again }) {
  useLanguage()
  const { sku } = record
  const [expanded, setExpanded] = useState(false)
  const [inspection, setInspection] = useState(null)
  const trigger = useRef(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    // The trigger is inert until the modal has actually left the top layer.
    if (!expanded && restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [expanded])
  const clips = usePlayerStore((s) => s.tracks[sku]?.list)
  const current = usePlayerStore((s) => s.current?.sku === sku ? s.current.k : -1)
  const running = usePlayerStore((s) => s.current?.sku === sku && s.status === 'playing')
  // Never offer a speculative groove while the pressing is being verified.
  // The main track list and transport stay usable throughout.
  const sides = useMemo(() => sidesOf(
    edition?.tracks, edition ? clips : [], edition?.assets, record.artists, edition?.discs,
  ), [edition, clips, record.artists])
  const names = Object.keys(sides).sort()
  const selected = faceOf(sides, current)
  const key = JSON.stringify([sku, current])
  // A manual flip lasts until a different track starts, even if it is on the
  // same pressing. Pausing and opening the dialog leave the inspection intact.
  if (inspection && inspection.key !== key) setInspection(null)
  // A physical flip can expose an undocumented reverse. The scene keeps
  // its physical slot, but no label, button or track belongs to that face.
  const unknown = expanded && inspection?.key === key && !sides[inspection.face]
  const face = unknown ? '' : (sides[inspection?.face] && inspection.face) || selected || names[0] || ''
  const rows = unknown ? [] : [...(sides[face] ?? []), ...unplaced(sides, clips)]
  const open = () => {
    if (edition && !edition.verified) again()
    setExpanded(true)
  }
  const close = () => {
    restoreFocus.current = true
    if (unknown) setInspection(null)
    setExpanded(false)
  }
  const select = (k) => {
    const player = usePlayerStore.getState()
    if (k == null || !player.tracks[sku]?.list[k]) return
    setInspection(null)
    if (k === current && player.status !== 'failed') player.toggle()
    else player.play(record, k)
  }
  const turn = face => setInspection({ key, face })
  const artwork = !unknown && <Paper key={sku + face} sku={sku} side={face} url={labelOf(edition?.assets, face)} />
  const platter = (
    <>
      <div className="vinyl-turn" data-face={face} data-running={running}>
        {expanded ? <Inspection key={edition?.verified ? sku : 'waiting'}
          {...{ edition, face, sides, current, running, select, turn }}>{artwork}</Inspection> : artwork}
      </div>
      {names.length > 0 && <div className="vinyl-sides" role="group" aria-label={t('Sides')}>
        {names.map((name) => <button key={name} type="button" aria-label={t('Side {side}', { side: name })}
          aria-pressed={name === face} onClick={() => turn(name)}>{name}</button>)}
      </div>}
    </>
  )
  // This may still turn out to be a flat photo: no disc shows before the shop has answered.
  // On a computer the button stays, so that the keyboard keeps its place from record to record.
  const known = Boolean(edition) || expanded
  return (
    <div data-part="Vinyl" data-sku={sku} aria-busy={!edition}
      className={desktop ? 'vinyl-inline' : 'vinyl-mini'}>
      {known && desktop && !expanded && platter}
      {(desktop || known) && <button type="button" className="vinyl-expand" ref={trigger} aria-haspopup="dialog"
        aria-label={t('Enlarge vinyl')} title={t('Enlarge vinyl')} onClick={open}>
        {!desktop && <span>{t('Enlarge vinyl')}</span>}
        <ExpandIcon />
      </button>}
      {expanded && <Expanded record={record} close={close} rows={rows} current={current}
        running={running} select={select}>{platter}</Expanded>}
    </div>
  )
}
