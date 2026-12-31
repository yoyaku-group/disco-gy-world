// The years as a landscape: one ridge per family of genres, as high as the number of
// records of that year. The line in the middle is the year in front; drag to move it.
// Props: families [{ id, name, hue, counts }], first (year), year, active (id), onYear, onFamily.
import { useEffect, useRef } from 'react'
import { count } from '../lib/words'

const HEAD = 3.6 // rows of room above the first ridge
const FOOT = 34 // px for the years
const STEP = () => Math.max(22, Math.min(46, window.innerWidth / 34)) // px per year

export default function Ridges({ families, first, last, year, active, onYear, onFamily }) {
  const canvas = useRef(null)
  const shown = useRef(year) // follows the year, a little behind
  const drag = useRef(null)
  const props = useRef({})
  useEffect(() => { props.current = { families, first, last, year, active } })

  useEffect(() => {
    const element = canvas.current
    const context = element.getContext('2d')
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame
    let drawn = ''
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const { families: rows, first: from, last: to, year: goal, active: chosen } = props.current
      if (!rows?.length) return
      const at = drag.current?.year ?? goal
      shown.current += still || drag.current ? at - shown.current : (at - shown.current) * .16
      if (Math.abs(at - shown.current) < .002) shown.current = at
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      const w = element.clientWidth
      const h = element.clientHeight
      const now = [shown.current, chosen, w, h, ratio].join()
      if (now === drawn) return
      drawn = now
      if (element.width !== w * ratio || element.height !== h * ratio) { element.width = w * ratio; element.height = h * ratio }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, w, h)
      const step = STEP()
      const x = (y) => w / 2 + (y - shown.current) * step
      const gap = (h - FOOT) / (rows.length + HEAD)
      const top = gap * HEAD
      rows.forEach((row, i) => {
        const base = top + gap * (i + 1)
        const most = Math.max(...row.counts)
        const high = gap * (HEAD + .85)
        const dim = chosen && chosen !== row.id
        context.beginPath()
        context.moveTo(x(from) - step, base)
        let before = [x(from) - step, base]
        row.counts.forEach((count, k) => {
          const point = [x(from + k), base - (count / most) ** .8 * high]
          const half = (before[0] + point[0]) / 2
          context.bezierCurveTo(half, before[1], half, point[1], ...point)
          before = point
        })
        const half = before[0] + step / 2
        context.bezierCurveTo(half, before[1], half, base, before[0] + step, base)
        const fill = context.createLinearGradient(0, base - high, 0, base)
        fill.addColorStop(0, `hsl(${row.hue} 72% ${dim ? 20 : 36}%)`)
        fill.addColorStop(1, 'rgba(6, 8, 11, .94)')
        context.fillStyle = fill
        context.fill()
        context.lineWidth = chosen === row.id ? 2.4 : 1.3
        context.strokeStyle = `hsl(${row.hue} ${dim ? 45 : 85}% ${dim ? 46 : 70}%)`
        context.stroke()
      })
      context.font = '500 12px "Space Grotesk", sans-serif'
      context.textAlign = 'center'
      for (let y = from; y <= to; y += 1) {
        if (x(y) < -30 || x(y) > w + 30) continue
        const ten = y % 10 === 0
        context.fillStyle = ten ? 'rgba(236, 243, 246, .85)' : 'rgba(236, 243, 246, .22)'
        context.fillRect(x(y), h - 26, 1, ten ? 9 : 5)
        if (ten) context.fillText(y, x(y), h - 4)
      }
      const glow = context.createLinearGradient(0, 0, 0, h)
      glow.addColorStop(0, 'rgba(236, 243, 246, 0)')
      glow.addColorStop(.12, 'rgba(236, 243, 246, .9)')
      context.fillStyle = glow
      context.fillRect(w / 2 - .75, 0, 1.5, h - 26)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])

  const clamp = (y) => Math.min(last, Math.max(first, y))
  return (
    <div className="ridges">
      <canvas
        ref={canvas}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, from: shown.current, year: shown.current, speed: 0, last: e.clientX, time: e.timeStamp } }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const since = e.timeStamp - drag.current.time
          if (since > 0) Object.assign(drag.current, { speed: (e.clientX - drag.current.last) / since, last: e.clientX, time: e.timeStamp })
          drag.current.year = clamp(drag.current.from - (e.clientX - drag.current.x) / STEP())
          onYear(Math.round(drag.current.year))
        }}
        onPointerUp={(e) => {
          const held = drag.current
          drag.current = null
          if (!held) return
          // Let go while moving: the years run on a little, as a list does under a thumb.
          if (Math.abs(e.clientX - held.x) > 5) {
            const flick = e.timeStamp - held.time < 60 && Math.abs(held.speed) > .4 ? held.speed * 180 / STEP() : 0
            return onYear(clamp(Math.round(held.year - flick)))
          }
          const box = e.currentTarget.getBoundingClientRect()
          onYear(clamp(Math.round(shown.current + (e.clientX - box.left - box.width / 2) / STEP())))
        }}
        onPointerCancel={() => { drag.current = null }}
        aria-hidden="true"
      />
      <ul className="ridge-names" style={{ top: `calc((100% - ${FOOT}px) * ${HEAD / (families.length + HEAD)})`, bottom: FOOT }}>
        {families.map((family) => (
          <li key={family.id}>
            <button type="button" aria-pressed={active === family.id} style={{ '--hue': family.hue }} onClick={() => onFamily(family.id)}>{family.name}{year >= first && <small>{count(family.counts[year - first])}</small>}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
