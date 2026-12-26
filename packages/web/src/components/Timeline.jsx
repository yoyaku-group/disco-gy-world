// The year of the map: a slider on a
// computer; on a phone, where the year comes from the address, a way back to all years.
import { useEffect, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import { t, useLanguage } from '../lib/words'

// The address is written at each change, and a browser refuses to do that all the time.
const PAUSE = 350

export default function Timeline({ layout }) {
  useLanguage()
  const genres = useStore((s) => s.map?.genres)
  const year = useStore((s) => s.year)
  const hidden = useStore((s) => s.view !== 'genres' || !!s.stop || !!s.page)
  const [draft, setDraft] = useState(null) // the year under the thumb, not yet written
  const pending = useRef({ timer: 0, year: null, last: null })

  useEffect(() => {
    const waiting = pending.current
    return () => clearTimeout(waiting.timer)
  }, [])

  if (hidden || !genres?.length) return null
  const first = Math.min(...genres.map((g) => g.year))
  const last = Math.max(...genres.map((g) => g.year))
  const shown = draft ?? Math.min(last, Math.max(first, year ?? last))

  if (layout !== 'computer') {
    if (year === null) return null
    return (
      <p className="world-year" data-part="Timeline">
        {t('The map in {year}', { year })}
        <button type="button" className="link" onClick={() => useStore.getState().setYear(null)}>{t('Show all years')}</button>
      </p>
    )
  }

  const write = () => {
    const waiting = pending.current
    useStore.getState().setYear(waiting.year >= last ? null : waiting.year)
    waiting.last = waiting.year
    waiting.timer = setTimeout(() => {
      waiting.timer = 0
      if (waiting.year !== waiting.last) write()
      else setDraft(null)
    }, PAUSE)
  }
  const change = (value) => {
    pending.current.year = value
    setDraft(value)
    if (!pending.current.timer) write()
  }

  // Since the youngest genre was born the map is what it is today.
  const label = shown === last ? t('The map today') : t('The map in {year}', { year: shown })
  return (
    <label className="world-year world-year-slider" data-part="Timeline">
      <span>{label}</span>
      <input type="range" min={first} max={last} value={shown} aria-valuetext={label} onChange={(e) => change(Number(e.target.value))} />
    </label>
  )
}
