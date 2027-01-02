// Writes all the results except "Records at YOYAKU", which is
// <RecordResults q>. "Artists" and "Labels" come from the records found, "Listening
// only" from `details` and releasesOf. Matching: utils/vibeSearch.js.
// Props: page (page.q: words typed, kept in the history). States: empty, searching,
// results, typos ("Nothing is spelled"), nothing found, a list that did not load, silent shop.
import { useEffect, useMemo, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import useDevice from '../hooks/useDevice'
import useStickyRoom from '../hooks/useStickyRoom'
import useShopStore from '../stores/useShopStore'
import RecordResults from '../shop/RecordResults'
import RecordStrip from '../shop/RecordStrip'
import { useRecordSearch } from '../shop/records'
import SelectionRow from '../player/SelectionRow'
import { releasesOf } from '../panels/names'
import { labelOf } from '../time/records'
import { announce, note } from '../lib/announce'
import { count, langOf, t, useLanguage } from '../lib/words'
import { findNames, findPlaces, findTracks, norm, spelled } from '../utils/vibeSearch'
import Icon from './Icon'
import PlaceRow from './PlaceRow'
import useKnownNames from './useKnownNames'
import useShopView from './useShopView'

const LABEL = 'Artist, record, label or genre'
const SETTLE = 800 // a screen reader hears the outcome once the typing has stopped

/** An artist or a label: its records at the shop, or what our data holds of it. */
const openName = (kind, name) => useStore.getState().open({ kind, id: name, title: name }, { push: true })

/** A name that only our data holds. Its tracks are asked first: "Loading" stands in the row meanwhile. */
function OwnName({ kind, name }) {
  const [busy, setBusy] = useState(false)
  const show = async () => {
    if (busy) return
    setBusy(true)
    announce(t('Loading'))
    const { n } = useStore.getState().nav
    const tracks = await releasesOf(kind, name)
    setBusy(false)
    if (useStore.getState().nav.n !== n) return // the visitor went on meanwhile
    if (tracks.length) useStore.getState().open({ kind: 'selection', id: name, title: name, tracks, sel: true }, { push: true })
    else note(t('This list did not load.'))
  }
  return (
    <button type="button" className="row" data-key={`${kind}-${name}`} onClick={show}>
      <span>{name}</span>
      <em lang={langOf(busy ? 'Loading' : 'Play the video')}>{busy ? t('Loading') : t('Play the video')}</em>
    </button>
  )
}

function Names({ title, names, inStock, onOpen }) {
  if (!names.length) return null
  return (
    <section>
      <h2>{title}</h2>
      <ul className="rows">
        {names.map((name) => (
          <li key={name}>
            <button type="button" className="row" data-key={`${title}-${name}`} onClick={() => onOpen(name)}>
              <span>{name}</span>
              {inStock?.has(name) && <em className="soft" lang={langOf('In stock')}>{t('In stock')}</em>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Before anything is typed: the fullest genres, or places to start. */
function Suggestions() {
  const map = useStore((s) => s.map)
  const { counts, silent, numbers } = useShopView()
  const { openPage } = useStore.getState()
  if (!map) return null
  const stocked = numbers && Object.values(counts).some((n) => n > 0)
  const ten = [...map.genres]
    .sort((a, b) => (stocked ? (counts[b.slug] ?? 0) - (counts[a.slug] ?? 0) : b.releases - a.releases))
    .slice(0, 10)
  const title = silent || !stocked ? 'Places to start' : 'Most records in stock today'
  return (
    <section>
      <h2 lang={langOf(title)}>{t(title)}</h2>
      <ul className="rows">
        {ten.map((genre) => (
          <PlaceRow key={genre.slug} slug={genre.slug} onClick={() => useStore.getState().open({ kind: 'genre', id: genre.slug }, { push: true })} />
        ))}
      </ul>
      <p><button type="button" className="link" onClick={() => openPage({ name: 'places' })}>{t('All places')}</button></p>
    </section>
  )
}

/** The shop and our selection hold few of the records there are: Explore looks among all of them. */
function AllEditions({ q }) {
  return (
    <p>
      <button
        type="button"
        className="link search-all"
        data-key="all-editions"
        onClick={() => useStore.getState().openPage({ name: 'browse', q: q.slice(0, 300) }, { push: true })}
      >
        {t('Look for “{words}” in all editions', { words: q })}
      </button>
    </p>
  )
}

/** Everything that answers, from the shop, the map and our selection. */
function Results({ q }) {
  const map = useStore((s) => s.map)
  const details = useStore((s) => s.details)
  const cities = useStore((s) => s.cities)
  const { counts, numbers, known: told } = useShopView()
  const shopSearch = useRecordSearch(q)
  const known = useKnownNames(q)

  const found = useMemo(() => {
    const data = { genres: map?.genres ?? [], details, cities: cities?.cities ?? [], counts }
    const artists = shopSearch.records.flatMap((r) => r.artists)
    const labels = shopSearch.records.flatMap((r) => r.labels)
    const look = (typo) => ({
      places: findPlaces(q, data, typo),
      tracks: findTracks(q, details, typo).slice(0, 12),
      artists: findNames(q, artists, typo).slice(0, 6),
      labels: findNames(q, labels, typo).slice(0, 6),
    })
    const exact = look(false)
    const ours = { artists: known.artists, labels: known.labels }
    // The shop answers a misspelled word with near titles: nothing is written that way there.
    const near = shopSearch.records.length > 0 && !shopSearch.records.some((r) => spelled(q, r))
    const empty = !exact.places.length && !exact.tracks.length && (near || !shopSearch.records.length)
      && !ours.artists.length && !ours.labels.length
    const settled = shopSearch.status !== 'loading' && known.status !== 'loading'
    // Nothing is found only where everybody has answered.
    const broken = settled && [shopSearch.status, known.status].includes('failed')
    const close = empty && settled && !broken ? look(true) : null
    if (close) {
      // Names our selection holds, reached through a typo.
      const tracks = Object.values(details?.genres ?? {}).flatMap((g) => g.records ?? [])
      close.ownArtists = findNames(q, tracks.map((x) => x.artist), true).slice(0, 4)
      close.ownLabels = findNames(q, tracks.map((x) => x.label).filter(Boolean), true).slice(0, 4)
    } else if (near && settled && !exact.places.length) {
      // Only our selection holds the word as typed: a place nearly spelled may be meant all the same.
      exact.places = findPlaces(q, data, true)
    }
    return { exact, ours, near, empty, settled, broken, close }
  }, [q, map, details, cities, counts, shopSearch.records, shopSearch.status, known.artists, known.labels, known.status])

  const { exact, ours, near, empty, settled, broken, close } = found
  // A name of the shop may have only records to come, or sold ones.
  const live = useShopStore((s) => s.offers)
  const buyable = useMemo(
    () => new Set(shopSearch.records.filter((r) => (live[r.sku]?.state ?? r.state) === 'buy').flatMap((r) => [...r.artists, ...r.labels])),
    [shopSearch.records, live],
  )
  // Near titles wait for the sentence above them: nothing moves under a finger.
  const n = near && !settled ? 0 : shopSearch.records.length
  const typos = close && (n || close.places.length || close.tracks.length || close.ownArtists.length || close.ownLabels.length)
  const shown = close ? close : exact
  const best = shown.places.find((p) => p.kind === 'genre')
  const places = shown.places.filter((p) => p !== best).slice(0, 8)
  const heard = !!best && (!told || counts[best.id] > 0) // a place without a record starts no sound
  const atShop = new Set([...shown.artists, ...shown.labels].map(norm))
  const onlyOurs = (names) => names.filter((name) => labelOf(name) && !atShop.has(norm(name)))
  const listening = close
    ? { artists: onlyOurs(close.ownArtists), labels: onlyOurs(close.ownLabels) }
    : { artists: onlyOurs(ours.artists).slice(0, 4), labels: onlyOurs(ours.labels).slice(0, 4) }

  const retry = () => {
    shopSearch.retry()
    if (known.status === 'failed') known.retry()
  }

  let said = ''
  if (close) said = typos ? t('Nothing is spelled “{words}”. Closest matches:', { words: q }) : t('Nothing found for “{words}”. Try an artist, a label or a genre.', { words: q })
  const outcome = settled ? said || [best?.name, n > 0 && t(n === 1 ? '1 record' : '{n} records', { n: count(n) })].filter(Boolean).join(', ') : ''
  useEffect(() => {
    if (!outcome) return
    const timer = setTimeout(() => announce(outcome), SETTLE)
    return () => clearTimeout(timer)
  }, [outcome])

  return (
    <>
      {!settled && !best && !n && <p className="soft" role="status">{t('Searching…')}</p>}
      {said && <p className="search-said">{said}</p>}
      {close && !typos && <><AllEditions q={q} /><Suggestions /></>}
      {best && (
        <section className="search-best">
          <h2>{best.name}{numbers && counts[best.id] > 0 && <span lang={langOf('{n} in stock')}>, {t('{n} in stock', { n: count(counts[best.id]) })}</span>}</h2>
          <RecordStrip genre={best.id} />
          <button
            type="button"
            className="btn btn-dark"
            data-key="go-there"
            onClick={() => useStore.getState().open({ kind: 'genre', id: best.id }, { sound: heard, push: true })}
          >
            {heard ? <><Icon name="play" />{t('Go there and listen')}</> : t('Go there')}
          </button>
        </section>
      )}
      {/* Known at once: above what the shop is still asked, so that it does not move under a finger. */}
      {places.length > 0 && (
        <section>
          <h2>{t('Places')}</h2>
          <ul className="rows">
            {places.map((place) => (
              <PlaceRow
                key={`${place.kind}-${place.id}`}
                {...(place.kind === 'city' ? { city: place } : { slug: place.id })}
                onClick={() => useStore.getState().open({ kind: place.kind, id: place.id }, { push: true })}
              />
            ))}
          </ul>
        </section>
      )}
      {(n > 0 || shopSearch.status !== 'ok' || (empty && broken)) && (
        <section>
          <RecordResults search={{ ...shopSearch, status: !n && empty && broken ? 'failed' : shopSearch.status, retry }} />
        </section>
      )}
      <Names title={t('Artists')} names={shown.artists} inStock={numbers ? buyable : null} onOpen={(name) => openName('artist', name)} />
      <Names title={t('Labels')} names={shown.labels} inStock={numbers ? buyable : null} onOpen={(name) => openName('label', name)} />
      {(shown.tracks.length > 0 || listening.artists.length > 0 || listening.labels.length > 0) && (
        <section className="search-listening">
          <h2 lang={langOf('Listening only')}>{t('Listening only')}</h2>
          <ul className="rows">
            {shown.tracks.map(({ slug, track }) => (
              <li key={`${track.artist}-${track.title}`}>
                <SelectionRow track={track} stop={{ kind: 'genre', id: slug }} />
              </li>
            ))}
            {[['artist', listening.artists], ['label', listening.labels]].flatMap(([kind, names]) => names.map((name) => (
              <li key={`${kind}-${name}`}><OwnName kind={kind} name={name} /></li>
            )))}
          </ul>
        </section>
      )}
      {settled && !(close && !typos) && <AllEditions q={q} />}
    </>
  )
}

export default function SearchPage({ page }) {
  useLanguage()
  const q = page.q ?? ''
  const { touch } = useDevice()
  const input = useRef(null)
  const results = useRef(null)
  const { openPage, loadDetails, loadCities } = useStore.getState()
  const words = q.trim()

  useEffect(() => { loadDetails(); loadCities() }, [loadDetails, loadCities])
  useStickyRoom(() => input.current?.closest('.search-form'), true)

  const change = (value) => openPage({ name: 'search', q: value })
  const submit = (event) => {
    event.preventDefault()
    // A touch screen puts its keyboard away; a computer keeps the field.
    if (touch) results.current.focus()
  }

  return (
    <div data-part="SearchPage">
      <form role="search" className="search-form" onSubmit={submit}>
        <input
          ref={input}
          id="search-field"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label={t(LABEL)}
          placeholder={t(LABEL)}
          value={q}
          onChange={(e) => change(e.target.value)}
        />
        {q && (
          <button
            type="button"
            className="tool search-clear"
            aria-label={t('Clear')}
            onClick={() => {
              change('')
              input.current.focus()
            }}
          >
            <Icon name="close" />
          </button>
        )}
      </form>
      <div className="search-results" ref={results} tabIndex={-1} role="region" aria-label={t('Results')}>
        {words ? <Results q={words} /> : <Suggestions />}
      </div>
    </div>
  )
}
