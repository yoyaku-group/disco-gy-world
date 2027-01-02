import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { followPublishedStyle, publishedStyle } from '#vinyl-compact'
import { flatFinish } from '../vinyl/flatFinish'
import { loadPreview } from './previews'
import { casePhotos } from './edition'

export function Icon({ name }) {
  const paths = {
    playing: 'M4 10v4M8 5v14M12 8v8M16 3v18M20 9v6',
    privacy: 'M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z M9 11l2 2 4-4',
    crate: 'M3 9h18v12H3z M5 6h14M7 3h10M9 13h6',
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    full: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
    small: 'M9 3v6H3 M15 3v6h6 M21 15h-6v6 M3 15h6v6',
    close: 'M5 5l14 14M19 5L5 19', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
    spin: 'M20 6v5h-5 M20 11a8 8 0 1 0-1.6 6M12 10a2 2 0 1 0 .01 0',
    flip: 'M12 2v3M12 9v6M12 19v3 M7 5C0 7 0 17 7 19M17 5c7 2 7 12 0 14M4 20l3-1-1-3M20 4l-3 1 1 3',
    eject: 'M4 17h16 M4 13l8-9 8 9z', stop: 'M6 6h12v12H6z',
    video: 'M7 4v16l13-8z', record: 'M12 2a10 10 0 1 0 .01 0 M12 9a3 3 0 1 0 .01 0',
  }
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" aria-hidden="true"><path d={paths[name]} /></svg>
}

export function Scan({ src, frame, alt = '' }) {
  const [failed, set] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    if (ref.current && src && src !== failed) return loadPreview(ref.current, src, () => set(src))
  }, [src, failed])
  if (!src || failed === src) return <Icon name="record" />
  const style = frame && { width: 100 / frame.width + '%', height: 100 / frame.height + '%',
    left: -100 * frame.x / frame.width + '%', top: -100 * frame.y / frame.height + '%' }
  return <img alt={alt} ref={ref} style={style || undefined} draggable="false" />
}

// Every size of the lightweight object, including the fallback when the
// GPU is unavailable. Only a verified sleeve occupies a square.
export function Miniature({ item, side = 'A', open = false, spinning = false, scan }) {
  const { style } = useSyncExternalStore(followPublishedStyle, publishedStyle)
  if (!item.payload) {
    const cover = casePhotos(item).find(s => s.role === 'sleeve_front')
    return cover ? <span className="dv-mini"><span className="dv-jacket"><Scan src={cover.src} /></span></span>
      : <span className="dv-empty"><Icon name="record" /></span>
  }
  const i = Math.max(0, item.sides.indexOf(side))
  const art = scan || item.display[i]?.scan
  const paper = !art && item.display[i]?.paper
  const { disc, label, spindle } = item.miniature
  const { cover_front, cover_back } = item.payload.assets
  const jacket = !scan && cover_front && (i % 2 ? cover_back : cover_front)
  return <span className={'dv-mini' + (jacket && open ? ' dv-pair' : '')}>
    {jacket && <span className="dv-jacket"><Scan src={jacket} /></span>}
    {(!jacket || open) &&
      <span className={'dv-disc' + (spinning ? ' turning' : '')} style={{
        ...flatFinish(style),
        '--disc': 100 * disc + '%', '--label': 100 * label + '%', '--hole': 100 * spindle + '%',
      }}>
        <span className="dv-label">{art ? <Scan src={art.src} frame={art.frame} /> :
          paper ? <img src={paper} alt="" draggable="false" /> :
          <span className="dv-type" aria-hidden="true">{item.catalogue || '#' + item.id}</span>}</span>
      </span>}
  </span>
}
