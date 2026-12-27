// The map without 3D: one drawing from map.json, a dot per genre
// and the family names; a tap on a family goes to its list.
// Props: still (a picture only: beside an open place or page on a computer). States: map
// not there yet. A name that would cover another is not drawn: its family is still in
// the list below.
import { useEffect, useRef, useState } from 'react'
import afterResize from '../lib/afterResize'
import useStore from '../stores/useStore'
import useShopView from './useShopView'
import placeNames, { TALL } from './placeNames'

const radius = (genre) => 1.2 + genre.size * 0.25 // of its dot, in units of the map

function goTo(id) {
  const heading = document.getElementById(`family-${id}`)
  heading?.scrollIntoView({ block: 'start' })
  heading?.focus({ preventScroll: true })
}

export default function FlatMap({ still = false }) {
  const map = useStore((s) => s.map)
  const { counts } = useShopView()
  const frame = useRef(null)
  const [box, setBox] = useState({ w: 0, h: 0, text: 1 })

  useEffect(() => {
    const element = frame.current
    const measure = () => setBox({
      w: element.clientWidth, h: element.clientHeight, text: parseFloat(getComputedStyle(element).fontSize) / 16 || 1,
    })
    measure()
    if (!window.ResizeObserver) return
    return afterResize([element], measure)
  }, [])

  if (!map) return <div className="flat-map" ref={frame} data-part="FlatMap" />
  // The drawing takes its size from the dots, not from their centres: every dot is whole.
  const left = Math.min(...map.genres.map((g) => g.x - radius(g)))
  const top = Math.min(...map.genres.map((g) => g.z - radius(g)))
  const wide = Math.max(...map.genres.map((g) => g.x + radius(g))) - left
  const high = Math.max(...map.genres.map((g) => g.z + radius(g))) - top
  const scale = Math.min(box.w / wide, box.h / high) || 0
  const at = (x, z) => [(box.w - wide * scale) / 2 + (x - left) * scale, (box.h - high * scale) / 2 + (z - top) * scale]
  const hue = Object.fromEntries(map.families.map((f) => [f.id, f.hue]))

  return (
    <div className="flat-map" ref={frame} data-part="FlatMap">
      <svg viewBox={`${left} ${top} ${wide} ${high}`} aria-hidden="true">
        {map.genres.map((g) => (
          <g key={g.slug}>
            <circle cx={g.x} cy={g.z} r={radius(g)} fill={`hsl(${hue[g.family]} 38% 68%)`} />
            {counts[g.slug] > 0 && <circle cx={g.x} cy={g.z} r="0.6" fill="var(--ink)" />}
          </g>
        ))}
      </svg>
      {scale > 0 && placeNames(map.families, at, box).map((name) => {
        const style = { left: name.x - name.w / 2, top: name.y - TALL / 2, width: name.w }
        return still
          ? <span key={name.id} style={style} aria-hidden="true">{name.name}</span>
          : <button key={name.id} type="button" style={style} onClick={() => goTo(name.id)}>{name.name}</button>
      })}
    </div>
  )
}
