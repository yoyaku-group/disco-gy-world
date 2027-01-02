import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { compactFinish, followPublishedStyle, publishedStyle } from '#vinyl-compact'
import { clock, share } from '../player/clock'
import { t, useLanguage } from '../lib/words'
import usePlayerStore from '../stores/usePlayerStore'
import { faceOf, labelOf, sidesOf, unplaced } from './pressing'
import { flatFinish } from './flatFinish'
import './vinyl.css'

function Surface({ finish }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    let disposed = false
    let release
    const lost = () => { delete canvas.dataset.drawn }
    canvas.addEventListener('webglcontextlost', lost)
    import('./render').then(({ drawRecord }) => {
      if (disposed) return
      release = drawRecord(canvas, finish)
      if (release) canvas.dataset.drawn = 'true'
    }).catch(lost)
    return () => {
      disposed = true
      canvas.removeEventListener('webglcontextlost', lost)
      release?.()
    }
  }, [finish])
  return <canvas aria-hidden="true" ref={ref} />
}

function Paper({ side, url, sku }) {
  const [failed, setFailed] = useState(null)
  return (
    <span className="vinyl-paper" aria-hidden="true">
      <b>{side}</b><small>{sku}</small>
      {url && failed !== url && <img alt="" src={url} draggable="false" onError={() => setFailed(url)} />}
    </span>
  )
}

// Positions on the outer edge play first. An equivalent row is always
// available to keyboards and touch screens in the enlarged view.
function Disc({ face, rows, label, sku, format, current, running, select, enlarge, publication }) {
  const [hover, setHover] = useState(null)
  const width = 54 / Math.max(1, rows.length)
  // The GPU frame depends on the physical bands and the finish. Updating the current
  // track, playing state or title does not recreate a renderer.
  const durations = JSON.stringify(rows.map(({ duration }) => ({ duration })))
  const { revision, style } = publication
  const finish = useMemo(() => compactFinish(JSON.parse(durations), format, style), [durations, format, style])
  const flipMs = finish?.flip ?? 420
  const disc = useRef(null)
  const previous = useRef(face)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = face
    if (!before || !face || before === face || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const direction = before < face ? 1 : -1
    const flip = disc.current.animate?.([
      { transform: 'rotateY(0)' },
      { transform: 'rotateY(' + 90 * direction + 'deg)', offset: .49 },
      { transform: 'rotateY(' + -90 * direction + 'deg)', offset: .51 },
      { transform: 'rotateY(0)' },
    ], { duration: flipMs, easing: 'ease-in-out' })
    return () => flip?.cancel()
  }, [face, flipMs])
  return (
    <div className="vinyl-disc" ref={disc} data-running={running} style={finish?.css}
      data-finish={finish ? 'published' : undefined} onPointerLeave={() => setHover(null)}>
      <Surface key={finish ? revision + ':' + format + ':' + durations : 'legacy'} finish={finish} />
      <div className="vinyl-plane">
        <svg viewBox="-100 -100 200 200" aria-hidden="true" focusable="false">
          {rows.slice(1).map((_, i) => (
            <circle key={i} className="vinyl-cut" r={finish?.gaps[i].radius ?? 94 - (i + 1) * width}
              strokeWidth={finish?.gaps[i].width ?? 1.5} />
          ))}
          {rows.map((row, i) => (
            <circle key={i} r={finish?.bands[i].radius ?? 94 - (i + .5) * width} strokeWidth={finish?.bands[i].width ?? width}
              data-position={row.position} data-playable={row.k != null}
              data-current={row.k === current} onPointerEnter={() => setHover(row)}
              onPointerLeave={() => setHover(null)}
              onClick={() => { if (row.k != null) select(row.k) }} />
          ))}
        </svg>
        <Paper key={sku + face} sku={sku} side={face} url={label} />
        {enlarge && <button className="vinyl-hub" type="button" aria-hidden="true"
          tabIndex={-1} onClick={enlarge} />}
      </div>
      {rows.includes(hover) && <span className="vinyl-tip" role="tooltip">
        {hover.position} · {hover.title}{hover.k == null && ' · ' + t('No excerpt')}
      </span>}
    </div>
  )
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
  const start = useRef(null)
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
        <div className="vinyl-stage"
          onTouchStart={(e) => { start.current = e.touches.length === 1 ? e.touches[0] : null }}
          onTouchMove={(e) => { if (e.touches.length > 1) start.current = null }}
          onTouchEnd={(e) => {
            const from = start.current
            const to = e.changedTouches[0]
            if (from && to.clientY - from.clientY > Math.max(70, Math.abs(to.clientX - from.clientX))) close()
          }}>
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
                <button type="button" disabled={row.k == null} aria-current={row.k === current || undefined}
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
  const publication = useSyncExternalStore(followPublishedStyle, publishedStyle)
  const { sku } = record
  const [expanded, setExpanded] = useState(false)
  const [inspection, setInspection] = useState(null)
  const trigger = useRef(null)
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
  const face = (sides[inspection?.face] && inspection.face) || selected || names[0] || ''
  const rows = [...(sides[face] ?? []), ...unplaced(sides, clips)]
  const open = () => {
    if (edition && !edition.verified) again()
    setExpanded(true)
  }
  const close = () => {
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
  }
  const select = (k) => {
    const player = usePlayerStore.getState()
    if (k == null || !player.tracks[sku]?.list[k]) return
    setInspection(null)
    if (k === current && player.status !== 'failed') player.toggle()
    else player.play(record, k)
  }
  const platter = (
    <>
      <div className="vinyl-turn" data-face={face}>
        <Disc publication={publication} face={face} rows={sides[face] ?? []} label={labelOf(edition?.assets, face)} sku={sku} format={edition?.format}
          running={running} current={current} select={select} enlarge={expanded ? null : open} />
      </div>
      {names.length > 0 && <div className="vinyl-sides" role="group" aria-label={t('Sides')}>
        {names.map((name) => <button key={name} type="button" aria-label={t('Side {side}', { side: name })}
          aria-pressed={name === face} onClick={() => setInspection({ key, face: name })}>{name}</button>)}
      </div>}
    </>
  )
  // This may still turn out to be a flat photo: no disc shows before the shop has answered.
  // On a computer the button stays, so that the keyboard keeps its place from record to record.
  const known = Boolean(edition) || expanded
  return (
    <div data-part="Vinyl" data-sku={sku} aria-busy={!edition} style={flatFinish(publication.style)}
      className={desktop ? 'vinyl-inline' : 'vinyl-mini'}>
      {known && desktop && !expanded && platter}
      {desktop && expanded && <span className="vinyl-standby" aria-hidden="true" />}
      {(desktop || known) && <button type="button" className="vinyl-expand" ref={trigger} aria-haspopup="dialog"
        aria-label={t('Enlarge vinyl')} title={t('Enlarge vinyl')} onClick={open}>
        {!desktop && <><i aria-hidden="true" /><span>{t('3D vinyl')}</span></>}
        <ExpandIcon />
      </button>}
      {expanded && <Expanded record={record} close={close} rows={rows} current={current}
        running={running} select={select}>{platter}</Expanded>}
    </div>
  )
}
