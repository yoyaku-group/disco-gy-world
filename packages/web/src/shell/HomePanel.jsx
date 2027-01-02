// The panel over the map, or the whole home without the map.
// Props: flat (no 3D: a page with the flat map), small (a very small window: no map).
// States: view (Genres, Cities, Planet); shop on, silent, off or without a count;
// after a first place, "Your walk"; map.json not loaded.
import useStore from '../stores/useStore'
import useSceneStore from '../stores/useSceneStore'
import useDevice from '../hooks/useDevice'
import { city as findCity, start } from '../lib/mapData'
import { count, langOf, t, useLanguage } from '../lib/words'
import FlatMap from './FlatMap'
import Icon from './Icon'
import MapButtons from './MapButtons'
import PlaceRows from './PlaceRows'
import SiteLinks from './SiteLinks'
import useShopView from './useShopView'
import { onward } from './actions'

const TITLES = { genres: 'Tap a place. Hear it.', earth: 'Tap a city. Hear it.', planet: 'Tap a land. Hear it.' }

const STOCK = 'A record on top means you can hear and buy right there. {n} records in stock today across the site.'

const Said = ({ english, values }) => <span lang={langOf(english)}>{t(english, values)} </span>

/** The sentence under "Each hill is a genre.": only what the shop has confirmed. */
function ShopLine({ shop }) {
  if (shop.silent) return <Said english="The shop is not answering, so no prices right now. The music still plays." />
  if (shop.off) return <Said english="The bright ones have the most to hear." />
  // The sentence keeps its room before the shop has answered: nothing moves under a finger.
  if (!shop.known) {
    return <span className="to-come" aria-hidden="true"><Said english={STOCK} values={{ n: count(1000) }} /></span>
  }
  if (!shop.numbers || !shop.total) return null
  return (
    <Said
      english={STOCK}
      values={{ n: count(shop.total) }}
    />
  )
}

/** The room of the button, before the map has said where to start. */
const ToCome = () => <span className="btn btn-dark to-come" aria-hidden="true"><Icon name="play" />{t('Start with {genre}', { genre: 'Funk' })}</span>

function StartButton({ view }) {
  const map = useStore((s) => s.map)
  const cities = useStore((s) => s.cities)
  const { counts } = useShopView()
  const { open } = useStore.getState()

  if (view === 'earth') {
    const stocked = cities?.cities.find((c) => c.genres.some((slug) => counts[slug] > 0))
    const first = findCity('berlin') ?? stocked ?? cities?.cities[0]
    if (!first) return <ToCome />
    return (
      <button type="button" className="btn btn-dark" data-key="start" onClick={() => open({ kind: 'city', id: first.id }, { sound: true })}>
        <Icon name="play" />{t('Start in {city}', { city: first.name })}
      </button>
    )
  }
  const first = map && start(counts)
  const name = first && map.genres.find((g) => g.slug === first.slug)?.name
  if (!name) return <ToCome />
  return (
    <button
      type="button"
      className="btn btn-dark"
      data-key="start"
      onClick={() => open({ kind: 'genre', id: first.slug }, { sound: true, walk: first.walk })}
    >
      <Icon name="play" />{t('Start with {genre}', { genre: name })}
    </button>
  )
}

/** After a first place: how far the visitor came, and the last records heard. */
function YourWalk() {
  const trail = useStore((s) => s.trail)
  const heard = useStore((s) => s.heard)
  const { open, openPage } = useStore.getState()
  const places = new Set(trail.map((p) => `${p.kind}:${p.id}`)).size
  const last = heard.slice(-6).reverse()
  const back = (sku) => open(
    { kind: 'list', id: 'heard', title: 'Your walk', skus: heard.map((r) => r.sku).reverse() },
    { sku, push: true },
  )

  return (
    <>
      <h1 tabIndex={-1}>{t('Your walk')}</h1>
      <p>
        {t(places === 1 ? '1 place' : '{n} places', { n: count(places) })}, {t(heard.length === 1 ? '1 record heard.' : '{n} records heard.', { n: count(heard.length) })}
      </p>
      {last.length > 0 && (
        <ul className="walk-sleeves">
          {last.map((record) => (
            <li key={record.sku}>
              <button type="button" aria-label={`${(record.artists ?? []).join(', ')}, ${record.title}`} onClick={() => back(record.sku)}>
                {record.image?.thumb ? <img src={record.image.thumb} alt="" /> : <span className="plain-sleeve" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="home-acts">
        <button type="button" className="btn btn-dark" onClick={onward}>{t('Where next?')}</button>
        <button type="button" className="link" onClick={() => openPage({ name: 'walk', id: 'mine' })}>{t('See it as a list')}</button>
      </p>
    </>
  )
}

export default function HomePanel({ flat = false, small = false }) {
  const [lang] = useLanguage()
  const { layout } = useDevice()
  const beside = layout === 'computer' || layout === 'sideways'
  const view = useStore((s) => s.view)
  const stopped = useSceneStore((s) => s.status === 'stopped')
  const mapError = useStore((s) => s.mapError)
  // One place opened by a link and nothing heard: the map still has to be explained.
  const walked = useStore((s) => s.heard.length > 0 || s.trail.some((p) => p.id !== s.trail[0].id || p.kind !== s.trail[0].kind))
  const shop = useShopView()
  const { openPage, loadMap } = useStore.getState()
  const list = <button type="button" className="link" onClick={() => openPage({ name: 'places' })}>{t('List of places')}</button>
  const page = flat || small

  let body
  if (mapError) {
    body = (
      <>
        <h1 tabIndex={-1} lang={langOf('The map did not load.')}>{t('The map did not load.')}</h1>
        <p><Said english="Check your connection, then try again. Search and the records in stock may still work." /></p>
        <p className="home-acts">
          <button type="button" className="btn btn-dark" lang={langOf('Try again')} onClick={loadMap}>{t('Try again')}</button>
        </p>
      </>
    )
  } else if (small) {
    body = (
      <>
        <h1 tabIndex={-1}>{t('Pick a place. Hear it.')}</h1>
        <p><Said english="The map needs a larger window. The list holds the same places." /></p>
        <p className="home-acts"><StartButton view="genres" />{list}</p>
      </>
    )
  } else if (flat) {
    body = (
      <>
        <h1 tabIndex={-1}>{t('Pick a place. Hear it.')}</h1>
        <p>
          <Said english={stopped ? 'Here is the flat map instead.' : 'This browser cannot draw the 3D world, so here is the flat map.'} />
          <Said english="Records and sound work the same." />
        </p>
        <p className="home-acts"><StartButton view="genres" /></p>
        <h2>{t('All places')}</h2>
        <PlaceRows sound />
        <p><a className="link" href={lang === 'fr' ? '/fr/genres' : '/genres'}>{t('See all genres without the map')}</a></p>
      </>
    )
  } else if (walked) {
    body = <YourWalk />
  } else {
    body = (
      <>
        <h1 tabIndex={-1}>{t(TITLES[view])}</h1>
        <p>
          {view === 'earth' && t('The scenes behind the records, from Detroit to Tbilisi.')}
          {view === 'planet' && t('The same genres, as lands on one planet.')}
          {view === 'genres' && <><Said english="Each hill is a genre." /><ShopLine shop={shop} /></>}
        </p>
        <p className="home-acts"><StartButton view={view} />{list}</p>
      </>
    )
  }

  return (
    <section className={page ? 'home home-page layer layer-page' : 'home'} data-part="HomePanel" aria-label={t('The map')}>
      {flat && !small && <FlatMap />}
      <div className="home-side">
        {!page && !mapError && <MapButtons />}
        <div className="home-panel" data-covers={page ? undefined : beside ? 'left' : 'bottom'}>
          {body}
          <SiteLinks />
        </div>
      </div>
    </section>
  )
}
