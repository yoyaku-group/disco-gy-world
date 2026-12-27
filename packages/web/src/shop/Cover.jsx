// The picture of a record of the shop: its own cover, over the
// plain sleeve of the map (white paper, a disc, a label in the family's colour), which
// stays when there is no cover or when it fails.
import { useState } from 'react'
import useStore from '../stores/useStore'
import { pictureOf } from './front'

export default function Cover({ record, large = false, eager = false, alt = '' }) {
  const slug = record.genres?.[0]
  const hue = useStore((s) => {
    const family = s.map?.genres.find((g) => g.slug === slug)?.family
    return s.map?.families.find((f) => f.id === family)?.hue
  })
  const src = pictureOf(record, large)
  const [failed, setFailed] = useState(null)
  return (
    <span className="cover" style={hue === undefined ? undefined : { '--tint': `hsl(${hue} 38% 68%)` }}>
      {src && failed !== src && (
        <img
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : undefined}
          decoding="async"
          draggable="false"
          onError={() => setFailed(src)}
        />
      )}
    </span>
  )
}
