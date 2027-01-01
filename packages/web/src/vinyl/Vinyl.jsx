import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { compactFinish } from '#vinyl-compact'
import { shopApi } from '../lib/shopApi'
import { clock, share } from '../player/clock'
import { t, useLanguage } from '../lib/words'
import usePlayerStore from '../stores/usePlayerStore'
import { faceOf, labelOf, sidesOf, unplaced } from './pressing'
import './vinyl.css'

// No extra work on a phone until the visitor opens the viewer. The player's
// existing track cache supplies an immediate layout when the shop is slow.
function useEdition(sku, enabled, attempt) {
  const [edition, setEdition] = useState(null)
  const verified = edition?.sku === sku && edition.verified === true
  useEffect(() => {
    if (!enabled || verified) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      const next = { sku }
      try {
        const [answer, { applyViewerPayload }] = await Promise.all([
          shopApi.vinyl(sku, { signal }), import('#vinyl-payload'),
        ])
        if (signal.aborted) return
        if (answer.data?.sku !== sku) return setEdition(next)
        await applyViewerPayload({
          loadAssets(assets) { next.assets = assets },
          loadGrooves(tracks) { next.tracks = tracks },
        }, answer.data, { presentation: 'deck' })
        next.discs = answer.data.disc_count
        next.format = answer.data.disc_format
        next.verified = true
      } catch { /* The edition is optional. Playback and the track list stand alone. */ }
      if (!signal.aborted) setEdition(next)
    }, 140)
    return () => { clearTimeout(timer); controller.abort() }
  }, [sku, enabled, verified, attempt])
  return edition?.sku === sku ? edition : null
}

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
function Disc({ face, rows, label, sku, format, current, running, select, enlarge }) {
  const [hover, setHover] = useState(null)
  const width = 54 / Math.max(1, rows.length)
  // The GPU frame depends only on the physical bands. Updating the current
  // track, playing state or title does not recreate a renderer.
  const durations = JSON.stringify(rows.map(({ duration }) => ({ duration })))
  const finish = useMemo(() => compactFinish(JSON.parse(durations), format), [durations, format])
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
      <Surface key={finish ? format + ':' + durations : 'legacy'} finish={finish} />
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

export default function Vinyl({ record, desktop }) {
  useLanguage()
  const { sku } = record
  const [expanded, setExpanded] = useState(false)
  const [inspection, setInspection] = useState(null)
  const trigger = useRef(null)
  const clips = usePlayerStore((s) => s.tracks[sku]?.list)
  const current = usePlayerStore((s) => s.current?.sku === sku ? s.current.k : -1)
  const running = usePlayerStore((s) => s.current?.sku === sku && s.status === 'playing')
  const [attempt, setAttempt] = useState(0)
  const edition = useEdition(sku, desktop || expanded, attempt)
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
    if (desktop && edition && !edition.verified) setAttempt((n) => n + 1)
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
        <Disc face={face} rows={sides[face] ?? []} label={labelOf(edition?.assets, face)} sku={sku} format={edition?.format}
          running={running} current={current} select={select} enlarge={expanded ? null : open} />
      </div>
      {names.length > 0 && <div className="vinyl-sides" role="group" aria-label={t('Sides')}>
        {names.map((name) => <button key={name} type="button" aria-label={t('Side {side}', { side: name })}
          aria-pressed={name === face} onClick={() => setInspection({ key, face: name })}>{name}</button>)}
      </div>}
    </>
  )
  return (
    <div data-part="Vinyl" data-sku={sku} aria-busy={(desktop || expanded) && !edition} className={desktop ? 'vinyl-inline' : 'vinyl-mini'}>
      {desktop && !expanded && platter}
      {desktop && expanded && <span className="vinyl-standby" aria-hidden="true" />}
      <button type="button" className="vinyl-expand" ref={trigger} aria-haspopup="dialog"
        aria-label={t('Enlarge vinyl')} title={t('Enlarge vinyl')} onClick={open}>
        {!desktop && <><i aria-hidden="true" /><span>{t('3D vinyl')}</span></>}
        <ExpandIcon />
      </button>
      {expanded && <Expanded record={record} close={close} rows={rows} current={current}
        running={running} select={select}>{platter}</Expanded>}
    </div>
  )
}
