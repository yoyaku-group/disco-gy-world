// Owner: lot 1 (shell). One place in a list: its colour, its name, what can be bought today.
// Props: slug (a genre) or city, onClick.
import useStore from '../stores/useStore'
import { count, langOf, t, useLanguage } from '../lib/words'
import useShopView from './useShopView'

export default function PlaceRow({ slug, city, onClick }) {
  useLanguage()
  const map = useStore((s) => s.map)
  const { counts, numbers } = useShopView()
  const genre = slug && map?.genres.find((g) => g.slug === slug)
  const hue = genre && map.families.find((f) => f.id === genre.family)?.hue
  const stocked = !!genre && counts[slug] > 0

  return (
    <li>
      <button type="button" className="row" data-key={`place-${slug ?? city.id}`} onClick={onClick}>
        <i
          className={city ? 'dot dot-city' : stocked ? 'dot dot-stock' : 'dot'}
          style={genre ? { backgroundColor: `hsl(${hue} 38% 68%)` } : undefined}
          aria-hidden="true"
        />
        <span>{city ? city.name : genre?.name}</span>
        {city && <em className="soft">City</em>}
        {stocked && numbers && <em lang={langOf('{n} in stock')}>{t('{n} in stock', { n: count(counts[slug]) })}</em>}
      </button>
    </li>
  )
}
