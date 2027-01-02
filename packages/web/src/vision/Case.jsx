import { useState } from 'react'
import { Icon, Scan } from './Objects'
import { useCopy } from './words'

// Photographs of an optical case, never textures for a vinyl mesh.
export function Case({ photos, inspect, setInspect }) {
  const t = useCopy()
  const [index, setIndex] = useState(0)
  const current = photos[index]
  const name = scan => scan.role === 'sleeve_back' ? t('Back cover') : t('Front cover')
  const enlarge = !inspect
  const flip = photos.length > 1
  return <section className="dv-stage dv-case" aria-label={t('CD case')}>
    <div className="dv-caption dv-mono">
      <span><i />{t('CD case')}</span>
      <span aria-live="polite">{name(current)}</span>
      {inspect && <button className="dv-shrink" aria-label={t('Compact view')} onClick={() => setInspect(false)}>
        <Icon name="small" /></button>}
    </div>
    <div className="dv-object">
      <button className="dv-placeholder" aria-label={enlarge ? t('Enlarge') : flip ? t('Flip') : name(current)}
        onClick={() => enlarge ? setInspect(true) : setIndex((index + 1) % photos.length)}
        disabled={!enlarge && !flip}>
        <span className="dv-mini"><Scan key={current.key} src={current.src} alt={name(current)} /></span>
      </button>
    </div>
    <div className="dv-stage-foot">
      <div className="dv-tools">
        {photos.map((scan, i) => <button key={scan.key} aria-pressed={i === index}
          onClick={() => { setIndex(i); setInspect(true) }}>{name(scan)}</button>)}
      </div>
    </div>
  </section>
}

// There is no evidence about the running order on the physical CD. Keep
// timings only on the catalogue rows. No ordering here ever binds a player.
export function CDTracks({ item }) {
  const t = useCopy()
  const imprint = item.raw.package
  const differing = new Set(imprint?.differences)
  const compare = differing.size > 0
  const printed = compare ? imprint.tracklist : []
  const count = Math.max(item.tracks.length, printed.length)
  return <table className="dv-comparison">
    {compare && <caption>{t('The CD case and the catalogue disagree. Highlighted positions are unconfirmed.')}</caption>}
    <thead><tr>
      <th scope="col">#</th>
      <th scope="col">{t('Catalogue')} · {item.tracks.length}</th>
      {compare && <th scope="col">{t('CD case')} · {printed.length}</th>}
    </tr></thead>
    <tbody>{Array.from({ length: count }, (_, i) => {
      const track = item.tracks[i]
      const pos = String(i + 1)
      const uncertain = differing.has(pos)
      return <tr key={pos} data-difference={uncertain}>
        <th scope="row" className="dv-mono">{pos}{uncertain && <span aria-label={t('Unconfirmed')}>*</span>}</th>
        <td>{track?.artist && <small>{track.artist} · </small>}{track?.title || '—'}
          {track?.duration && <time>{item.raw.tracklist[i].duration}</time>}</td>
        {compare && <td>{printed[i]?.title || '—'}</td>}
      </tr>
    })}</tbody>
  </table>
}
