// The records of a year in a crate, seen from the front: a wheel, a thumb or the arrows flip
// through them. The one in front stands a little higher; those already seen lean towards you.
// Props: items, more (asks for the next page, or null), dig, onYear.
import { useEffect, useRef, useState } from 'react'
import { count, t, useLanguage } from '../lib/words'
import { NextIcon, PauseIcon, PlayIcon } from '../player/icons'
import Details from './Details'
import Picture from './Picture'
import usePlayer, { answers, firstOf, toggle } from './player'
import { BEHIND, place } from './stand'
import './crate.css'

const SEEN = 3 // and leaning before it
const WHEEL = 90 // px of a wheel for one record
const THUMB = 62 // px of a thumb for one record
const SETTLED = 650 // ms on a record before it plays by itself

export default function Crate({ items, more, dig, onYear }) {
  useLanguage()
  const [at, setAt] = useState(0) // the place in the crate, between two records under a thumb
  const [held, setHeld] = useState(false)
  const [follow, setFollow] = useState(false)
  const box = useRef(null)
  const drag = useRef(null)
  const now = usePlayer((s) => s.record?.id)
  const status = usePlayer((s) => s.status)
  const gone = usePlayer((s) => s.gone)

  const last = items.length - 1
  const inside = (to) => Math.max(0, Math.min(last, to))
  const front = Math.round(inside(at))
  const record = items[front]
  const first = firstOf(record, gone)
  const go = (to) => setAt(inside(Math.round(to)))
  const settle = () => { setHeld(false); setAt((was) => inside(Math.round(was))) } // where the thumb left it

  // A crate with other records starts at its front.
  const [start, setStart] = useState(items[0]?.id)
  if (items[0]?.id !== start) { setStart(items[0]?.id); setAt(0) }
  else if (at > last && last >= 0) setAt(last) // the same crate with fewer records

  useEffect(() => { if (more && last - front < BEHIND + 6) more() }, [more, last, front])
  useEffect(() => { usePlayer.getState().extend(items) }, [items])

  // The record that starts to play comes to the front, whoever chose it.
  const [heard, setHeard] = useState(now)
  if (now !== heard) {
    setHeard(now)
    const where = items.findIndex((r) => r.id === now)
    if (where >= 0 && !held) setAt(where)
  }

  useEffect(() => {
    if (!follow || held || !first || now === record.id) return
    const timer = setTimeout(() => usePlayer.getState().play(record, first, items), SETTLED)
    return () => clearTimeout(timer)
  }, [follow, held, first, record, now, items])

  // A wheel flips the records; at both ends of the crate the page scrolls again.
  const turn = useRef(null)
  const rest = useRef(null)
  useEffect(() => {
    turn.current = (e) => {
      const by = (e.deltaMode ? e.deltaY * 30 : e.deltaY) / WHEEL
      if (held || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || (by < 0 && at <= 0) || (by > 0 && at >= last)) return
      e.preventDefault()
      setAt((was) => Math.max(0, Math.min(last, was + Math.max(-1, Math.min(1, by)))))
      clearTimeout(rest.current)
      rest.current = setTimeout(() => setAt((was) => Math.round(was)), 160)
    }
  })
  useEffect(() => {
    const element = box.current
    const wheel = (e) => turn.current(e)
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const press = (i) => {
    if (i !== front) return go(i)
    if (!first) return
    if (now === record.id && answers(status)) toggle()
    else usePlayer.getState().play(record, first, items)
  }
  const keys = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -Infinity, End: Infinity }
  const drawn = []
  for (let i = Math.max(0, Math.floor(at) - SEEN); i <= Math.min(last, Math.ceil(at) + BEHIND); i += 1) drawn.push(i)
  const playing = now === record?.id && status === 'playing'

  return (
    <div className="crate" data-held={held ? '' : undefined}>
      <div
        ref={box}
        className="crate-box"
        role="group"
        tabIndex={0}
        aria-label={t('The crate: up and down arrows flip through the records')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target === e.currentTarget) press(front)
          if (!(e.key in keys)) return
          e.preventDefault()
          go(keys[e.key] === -Infinity ? 0 : keys[e.key] === Infinity ? last : front + keys[e.key])
        }}
        onPointerDown={(e) => { clearTimeout(rest.current); if (e.button === 0) drag.current = { y: e.clientY, at, moved: false, id: e.pointerId } }}
        onPointerMove={(e) => {
          const held_ = drag.current
          if (!held_ || held_.id !== e.pointerId) return
          const by = held_.y - e.clientY
          if (!held_.moved && Math.abs(by) < 6) return
          if (!held_.moved) { held_.moved = true; e.currentTarget.setPointerCapture(e.pointerId); setHeld(true) }
          setAt(inside(held_.at + by / THUMB))
        }}
        onPointerUp={() => { if (drag.current?.moved) settle(); else drag.current = null }}
        onPointerCancel={() => { drag.current = null; settle() }}
        onClickCapture={(e) => { if (drag.current?.moved) { e.stopPropagation(); e.preventDefault() } drag.current = null }}
      >
        <ol className="crate-records">
          {drawn.map((i) => (
            <li key={items[i].id} style={{ ...place(i - at), zIndex: 1000 - Math.round((i - at) * 2) }} data-front={i === front ? '' : undefined}>
              <button type="button" tabIndex={-1} aria-hidden={i === front ? undefined : true} aria-label={i === front && first ? t(playing ? 'Pause {title}' : 'Play {title}', { title: items[i].title }) : items[i].title} onClick={() => press(i)}>
                <Picture record={items[i]} eager />
                {i === front && first && <span className="tile-sign">{playing ? <PauseIcon /> : <PlayIcon />}</span>}
              </button>
            </li>
          ))}
        </ol>
        <div className="crate-front" aria-hidden="true" />
      </div>
      <div className="crate-side details">
        {/* Not `disabled` at the ends: the key held by a keyboard would lose its place on the page. */}
        <div className="crate-keys">
          <button type="button" className="back" aria-label={t('Previous record')} aria-disabled={front === 0} onClick={() => go(front - 1)}><NextIcon /></button>
          <span>{count(front + 1)} / {count(items.length)}{more ? '+' : ''}</span>
          <button type="button" aria-label={t('Next record')} aria-disabled={front === last} onClick={() => go(front + 1)}><NextIcon /></button>
          <label><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />{t('Play while digging')}</label>
        </div>
        {record && (
          <>
            <h3 aria-live="polite">{record.title}</h3>
            <Details record={record} list={items} dig={dig} onYear={onYear} />
          </>
        )}
      </div>
    </div>
  )
}
