// Owner: lot 1 (shell). The places as rows: "All places", and the home without the map.
// Props: sound (a row of the flat map starts an excerpt; a list stays silent).
// States: map not there yet, counts known or not.
import useStore from '../stores/useStore'
import PlaceRow from './PlaceRow'
import useShopView from './useShopView'

/** Families in the order of map.json, each with its text; in a family, the fullest first. */
export default function PlaceRows({ sound = false }) {
  const map = useStore((s) => s.map)
  const { counts } = useShopView()
  const { open } = useStore.getState()
  if (!map) return null
  return map.families.map((family) => (
    <section key={family.id} className="family">
      <h3 id={`family-${family.id}`} tabIndex={-1}>{family.name}</h3>
      {family.text && <p className="soft">{family.text}</p>}
      <ul className="rows">
        {map.genres
          .filter((g) => g.family === family.id)
          .sort((a, b) => (counts[b.slug] ?? 0) - (counts[a.slug] ?? 0) || a.name.localeCompare(b.name))
          .map((genre) => (
            <PlaceRow key={genre.slug} slug={genre.slug} onClick={() => open({ kind: 'genre', id: genre.slug }, { sound })} />
          ))}
      </ul>
    </section>
  ))
}
