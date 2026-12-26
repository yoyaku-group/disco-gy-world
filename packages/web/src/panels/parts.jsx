// Small pieces shared by the panels.
import useStore from '../stores/useStore'
import { langOf, t, useLanguage } from '../lib/words'

/** A sentence in the language of the page, marked when it is French. */
export function T({ k, values }) {
  useLanguage()
  return <span lang={langOf(k)}>{t(k, values)}</span>
}

const PATHS = {
  next: 'M9 5l7 7-7 7',
  share: 'M12 15V4M8 7.5L12 3.5l4 4M5 12v8h14v-8',
  play: 'M7 4l13 8-13 8z',
}

export function Icon({ name }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  )
}

/** The disc of a genre in the colour of its family; a hole when it has records. */
export function Dot({ slug, stocked = false }) {
  const hue = useStore((s) => {
    const family = s.map?.genres.find((g) => g.slug === slug)?.family
    return s.map?.families.find((f) => f.id === family)?.hue
  })
  return (
    <i
      className="dot"
      data-stocked={stocked || undefined}
      style={hue === undefined ? undefined : { backgroundColor: `hsl(${hue} 38% 68%)` }}
      aria-hidden="true"
    />
  )
}

/** Grey rows while a list loads. */
export function Loading({ rows = 3 }) {
  return (
    <div className="loading">
      <p className="sr" role="status"><T k="Loading" /></p>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="grey" aria-hidden="true"><b /><b /></div>)}
    </div>
  )
}

export function Failed({ onRetry, text = 'This list did not load.' }) {
  return (
    <div className="failed">
      <p role="status"><T k={text} /></p>
      <button type="button" className="btn btn-outline" onClick={onRetry}><T k="Try again" /></button>
    </div>
  )
}
