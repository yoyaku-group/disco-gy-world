// The years as a landscape: one ridge per family of genres, as high as the number of
// records of that year. The line in the middle is the year in front; drag to move it. A family
// with next to nothing in that year leaves, and the others take its room.
// Props: families [{ id, name, hue, counts }], first (year), year, active (id), onYear, onFamily.
import { useEffect, useRef } from 'react'
import { count } from '../lib/words'
import { inSight } from './inSight'
import { ENOUGH } from './records'

const HEAD = 3.2 // rows of room above the first ridge
const FOOT = 30 // px for the years
const STEP = () => Math.max(22, Math.min(46, window.innerWidth / 34)) // px per year

export default function Ridges({ families, first, last, year, active, onYear, onFamily }) {
  const canvas = useRef(null)
  const shown = useRef(year) // follows the year, a little behind
  const drag = useRef(null)
  const room = useRef({}) // how much of its row each family has now, 0 to 1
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
      const share = (row) => room.current[row.id]
      for (const row of rows) {
        const wanted = row.counts[goal - from] >= ENOUGH ? 1 : 0
        const had = share(row) ?? wanted
        room.current[row.id] = still || Math.abs(wanted - had) < .004 ? wanted : had + (wanted - had) * .16
      }
      const now = [shown.current, chosen, w, h, ratio, ...rows.map(share)].join()
      if (now === drawn) return
      drawn = now
      if (element.width !== w * ratio || element.height !== h * ratio) { element.width = w * ratio; element.height = h * ratio }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, w, h)
      const step = STEP()
      const x = (y) => w / 2 + (y - shown.current) * step
      const gap = (h - FOOT) / (rows.reduce((sum, row) => sum + share(row), 0) + HEAD)
      let base = gap * HEAD
      rows.forEach((row) => {
        const part = share(row)
        if (!part) return
        base += gap * part
        const most = Math.max(...row.counts)
        const high = gap * (HEAD + .85) * part
        const dim = chosen && chosen !== row.id
        const points = [[x(from) - step, base, 0], ...row.counts.map((n, k) => [x(from + k), base - (n / most) ** .8 * high, n])]
        points.push([points.at(-1)[0] + step, base, 0])
        const to = (path, k) => {
          const half = (points[k - 1][0] + points[k][0]) / 2
          path.bezierCurveTo(half, points[k - 1][1], half, points[k][1], points[k][0], points[k][1])
        }
        context.globalAlpha = part
        context.beginPath()
        context.moveTo(points[0][0], points[0][1])
        for (let k = 1; k < points.length; k += 1) to(context, k)
        const fill = context.createLinearGradient(0, base - high, 0, base)
        fill.addColorStop(0, `hsl(${row.hue} 72% ${dim ? 20 : 36}%)`)
        fill.addColorStop(1, 'rgba(6, 8, 11, .94)')
        context.fillStyle = fill
        context.fill()
        context.lineWidth = chosen === row.id ? 2.4 : 1.3
        context.strokeStyle = `hsl(${row.hue} ${dim ? 45 : 85}% ${dim ? 46 : 70}%)`
        // The line only runs where there are records: an empty decade is not a flat line.
        context.beginPath()
        for (let k = 1; k < points.length; k += 1) {
          if (Math.min(points[k - 1][2], points[k][2]) < ENOUGH) continue
          context.moveTo(points[k - 1][0], points[k - 1][1])
          to(context, k)
        }
        context.stroke()
        context.globalAlpha = 1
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

  // Where the names stand in one line that scrolls, the chosen one is in sight.
  const names = useRef(null)
  useEffect(() => inSight(names.current), [active])

  const there = (family) => family.counts[year - first] >= ENOUGH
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
      <ul ref={names} className="ridge-names" style={{ top: `calc((100% - ${FOOT}px) * ${HEAD / (families.filter(there).length + HEAD)})`, bottom: FOOT }}>
        {families.map((family) => (
          <li key={family.id} data-away={there(family) ? undefined : ''}>
            <button type="button" aria-pressed={active === family.id} style={{ '--hue': family.hue }} onClick={() => onFamily(family.id)}>{family.name}<small>{count(family.counts[year - first] ?? 0)}</small></button>
          </li>
        ))}
      </ul>
    </div>
  )
}
