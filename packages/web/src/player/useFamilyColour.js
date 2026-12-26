// Owner: lot 3 (player). The colour of the family a track of our selection belongs to.
import useStore from '../stores/useStore'
import { genreOf } from './tracks'

export default function useFamilyColour(track) {
  const map = useStore((s) => s.map)
  useStore((s) => s.details) // the genre of a track is found in genres.json
  const slug = genreOf(track)
  const family = map?.genres.find((g) => g.slug === slug)?.family
  const hue = map?.families.find((f) => f.id === family)?.hue
  return hue === undefined ? 'var(--edge)' : `hsl(${hue} 34% 62%)`
}
