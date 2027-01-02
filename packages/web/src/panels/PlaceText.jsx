// "About {Genre}", and in a city "About {City}".
// Props: stop, genre (slug; may be absent). States: loading, text, failed, no text.
import { useData } from './data'
import { Failed, Loading } from './parts'
import { city as findCity } from '../lib/mapData'
import { t, useLanguage } from '../lib/words'

/** `brief`: the page already says the family and the period under its title. */
export default function PlaceText({ stop, genre, brief = false }) {
  useLanguage()
  const slug = genre ?? (stop?.kind === 'genre' ? stop.id : null)
  const inCity = stop?.kind === 'city'
  const details = useData('details', !!slug)
  const cities = useData('cities', inCity)
  const map = useData('map').data
  const found = map?.genres.find((g) => g.slug === slug)
  const name = found?.name
  const genreText = slug ? details.data?.genres[slug]?.text : null
  const born = slug ? details.data?.genres[slug]?.birthplace : null
  const family = map?.families.find((f) => f.id === found?.family)?.name
  const facts = [
    !brief && [family, found?.period].filter(Boolean).join(', '),
    born && t('Birthplace: {place}', { place: born }),
  ].filter(Boolean)
  const city = inCity && cities.data ? findCity(stop.id) : null
  const asked = [...(slug ? [details] : []), ...(inCity ? [cities] : [])]
  const failed = asked.find((d) => d.status === 'failed')

  return (
    <div className="place-text" data-part="PlaceText" data-genre={slug ?? undefined}>
      {failed && <Failed text="This text did not load." onRetry={failed.retry} />}
      {!failed && asked.some((d) => d.status === 'loading') && <Loading rows={1} />}
      {name && genreText && (
        <section>
          <h3>{t('About {genre}', { genre: name })}</h3>
          {facts.length > 0 && <p className="place-facts">{facts.map((fact) => <span key={fact}>{fact}</span>)}</p>}
          <p>{genreText}</p>
        </section>
      )}
      {city?.text && (
        <section>
          <h3>{t('About {genre}', { genre: city.name })}</h3>
          <p>{city.text}</p>
        </section>
      )}
    </div>
  )
}
