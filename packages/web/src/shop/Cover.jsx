// The picture of a record of the shop: its own cover, over the
// plain sleeve of the map (white paper, a disc, a label in the family's colour), which
// stays when there is no cover or when it fails. `sleeve` (vinyl/pressing.js, sleeveOf) is
// what the shop shows instead of the cover; the cover stands in when that fails.
import { useState } from 'react'
import useStore from '../stores/useStore'
import { pictureOf } from './front'

export default function Cover({ record, sleeve, large = false, eager = false, alt = '' }) {
  const slug = record.genres?.[0]
  const hue = useStore((s) => {
    const family = s.map?.genres.find((g) => g.slug === slug)?.family
    return s.map?.families.find((f) => f.id === family)?.hue
  })
  const [failed, setFailed] = useState([])
  const src = [sleeve?.src, pictureOf(record, large)].find((url) => url && !failed.includes(url))
  const paper = src && src === sleeve?.src ? sleeve.paper : undefined
  const tint = hue === undefined ? undefined : `hsl(${hue} 38% 68%)`
  return (
    <span className="cover" data-paper={paper} style={{ '--tint': tint, ...(paper && sleeve.style) }}>
      {src && (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : undefined}
          decoding="async"
          draggable="false"
          onError={() => setFailed((before) => [...before, src])}
        />
      )}
    </span>
  )
}
