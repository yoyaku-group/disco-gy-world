// "Browse through time": the catalogue of Discogs year by year, and what each record sounds
// like. Its address: y (year), g (genre), all=1 (every pressing), sound=1 (only what can be
// heard), q (a search through all years).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlayIcon } from '../player/icons'
import { count, t, useLanguage } from '../lib/words'
import Crate from './Crate'
import Dock from './Dock'
import Filters from './Filters'
import { inSight } from './inSight'
import { narrow } from './narrow'
import Ridges from './Ridges'
import Sheet from './Sheet'
import { Pages, Tiles } from './Wall'
import usePlayer, { firstOf, toggle } from './player'
import { ENOUGH, fromChoice, releases, useAnswer, usePages } from './records'

const FIRST = { year: 1988, slug: 'house' }
const readAddress = () => {
  const asked = new URLSearchParams(window.location.search)
  return {
    year: Number(asked.get('y')) || FIRST.year, wanted: asked.get('g') || FIRST.slug,
    all: asked.get('all') === '1', crate: asked.get('view') === 'crate', q: (asked.get('q') ?? '').trim(),
    filters: { country: asked.get('c') ?? '', format: asked.get('f') ?? '', sound: asked.get('sound') === '1', stock: asked.get('stock') === '1' },
  }
}
const TYPING = 350
// The families that the map of World does not show: their genres have no place to go to.
const NOT_ON_MAP = /^(all|rock|pop|folk|classical|blues|latin|screen|spoken)-/
const fileOf = (slug) => `/data/time/${slug.replace(/[^a-z0-9-]/g, '-')}.json`

function Search({ value, onChange }) {
  const [text, setText] = useState(value)
  const [known, setKnown] = useState(value)
  // Asked from a card, or cleared. Its own search comes back without the space after a word: that one stays.
  if (known !== value) { setKnown(value); if (text.trim() !== value) setText(value) }
  useEffect(() => {
    if (text === value) return
    const timer = setTimeout(() => onChange(text), TYPING)
    return () => clearTimeout(timer)
  }, [text, value, onChange])
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); onChange(text) }}>
      <input type="search" value={text} maxLength={200} aria-label={t('Search all years')} placeholder={t('Artist, title, label or reference')} onChange={(e) => setText(e.target.value)} />
    </form>
  )
}

function Results({ q, dig, open }) {
  const pages = usePages(releases({ q, sort: 'best' }))
  const title = useRef(null)
  // Asked from a card or a sheet that is no longer there: the reading goes on from here, not from the top.
  useEffect(() => {
    // Once the sheet has closed: until then nothing outside it takes the focus.
    const timer = setTimeout(() => { if (document.activeElement === document.body) title.current.focus({ preventScroll: true }) })
    return () => clearTimeout(timer)
  }, [])
  return (
    <section className="wall">
      <div className="wall-head"><h2 ref={title} tabIndex={-1}>{q}</h2><button type="button" className="quiet" onClick={() => dig('')}>{t('Back to the years')}</button></div>
      <Pages pages={pages} open={(record) => open(record, pages.items)} empty={t('No results')} />
    </section>
  )
}

export default function TimePage() {
  const [lang, setLang] = useLanguage()
  const [asked] = useState(readAddress)
  const [year, setYear] = useState(asked.year)
  const [wanted, setWanted] = useState(asked.wanted) // what was chosen; `slug` is what this year has
  const [all, setAll] = useState(asked.all)
  const [filters, setFilters] = useState(asked.filters)
  const { sound } = filters
  const [crate, setCrate] = useState(asked.crate)
  const [q, setQ] = useState(asked.q)
  const { data, failed } = useAnswer('/data/time/years.json')
  const playing = usePlayer((s) => s.record)
  const gone = usePlayer((s) => s.gone)
  const wall = useRef(null)
  const genres = useRef(null)

  const at = data ? year - data.first : 0
  const families = useMemo(() => data?.families.map((family) => {
    const own = data.genres.filter((g) => g.family === family.id)
    const whole = own.find((g) => g.slug === `all-${family.id}`)
    const summed = whole ? [whole] : own // one that holds every record of its family is enough
    // Without one genre to open in a year, the family is not there either.
    const open = (i) => own.some((g) => g.counts[i] >= ENOUGH)
    return { ...family, counts: summed[0].counts.map((_, i) => (open(i) ? summed.reduce((sum, g) => sum + g.counts[i], 0) : 0)) }
  }) ?? [], [data])
  // The genre that was chosen, when this year has enough of it. If not, the largest one of its
  // family, or else of the largest family; the chosen one comes back with its years.
  const largest = (id) => data.genres.filter((g) => g.family === id && g.counts[at] >= ENOUGH).sort((a, b) => b.counts[at] - a.counts[at])[0]
  const chosenGenre = data?.genres.find((g) => g.slug === wanted && g.counts.some(Boolean))
  let genre = chosenGenre
  if (genre && !(genre.counts[at] >= ENOUGH)) {
    genre = largest(genre.family)
      ?? [...families].sort((a, b) => b.counts[at] - a.counts[at]).map((f) => largest(f.id)).find(Boolean) ?? chosenGenre
  }
  const slug = genre?.slug ?? wanted
  const family = families.find((f) => f.id === genre?.family)
  const siblings = genre ? data.genres.filter((g) => g.family === genre.family && (g.counts[at] >= ENOUGH || g === genre))
    .sort((a, b) => b.counts[at] - a.counts[at]) : []
  useEffect(() => inSight(genres.current), [slug])
  const choice = useAnswer(fileOf(slug))
  const editions = useAnswer(`/api/v1/timeline?genre=${encodeURIComponent(slug)}`)

  const chosen = useMemo(() => (choice.data?.[year] ?? []).map(fromChoice(year)), [choice.data, year])
  const shown = useMemo(() => (sound ? chosen.filter((r) => r.tracks.length) : chosen), [chosen, sound])
  // The choices count in this year only; one that is not there comes back with its years.
  const facets = useAnswer(genre && !q ? `/api/v1/facets?${new URLSearchParams({ genre: slug, year })}` : null, 250)
  const left = narrow(facets.data, filters)
  const stock = filters.stock && !(facets.data && !left.available)
  const narrowed = !!(left.country || left.format || stock)
  // The 48 records to hear first are a file; everything else comes from the archive, page by page.
  const found = usePages(genre && !q && (all || narrowed) ? releases({
    genre: slug, year_min: year, year_max: year, mode: stock ? 'available' : sound ? 'listen' : undefined,
    country: left.country, format: left.format, sort: narrowed && !all ? 'wanted' : undefined,
  }) : null)
  // Of what is in stock, the archive does not tell what has a video.
  const pages = useMemo(() => (stock && sound ? { ...found, items: found.items.filter((r) => r.tracks.length) } : found), [found, stock, sound])
  const list = all || narrowed ? pages.items : shown
  const pressings = (narrowed || sound) && left.total != null ? left.total : editions.data?.years[year]

  const go = useCallback((y) => {
    if (data) setYear(Math.min(data.last, Math.max(data.first, y)))
  }, [data])
  const dig = useCallback((text) => {
    if (!text.trim() && window.history.state?.search) window.history.back()
    else setQ(text.trim())
    window.scrollTo({ top: 0 })
  }, [])
  const toYear = useCallback((y) => { setQ(''); go(y); window.scrollTo({ top: 0 }) }, [go])
  const toFamily = (id) => setWanted(largest(id)?.slug ?? wanted)
  const [sheet, setSheet] = useState(null) // { record, list }
  const open = (record, list) => setSheet({ record, list })

  // An address of the past with a genre or a year that is not there: the page opens all the same.
  if (data && !chosenGenre && wanted !== FIRST.slug) setWanted(FIRST.slug)
  if (data && (year < data.first || year > data.last || !Number.isInteger(year))) setYear(FIRST.year)

  // The music goes on: after the last record of a year, the first one of the next year with sound.
  const files = choice.data
  useEffect(() => usePlayer.subscribe((now, before) => {
    if (now.ended === before.ended || q || all || narrowed || !files || now.record?.year !== year) return
    const next = Object.keys(files).map(Number).sort((a, b) => a - b)
      .find((y) => y > year && y <= data.last && genre?.counts[y - data.first] >= ENOUGH && files[y].some((record) => record[6].length))
    if (!next) return
    const list = files[next].map(fromChoice(next))
    const record = list.find((r) => firstOf(r, now.gone))
    setYear(next)
    if (record) now.play(record, firstOf(record, now.gone), list)
  }), [files, data, genre, year, q, all, narrowed])

  useEffect(() => {
    const timer = setTimeout(() => {
      const address = new URLSearchParams({ y: year, g: wanted, ...(all && { all: 1 }), ...(filters.country && { c: filters.country }), ...(filters.format && { f: filters.format }), ...(sound && { sound: 1 }), ...(filters.stock && { stock: 1 }), ...(crate && { view: 'crate' }), ...(q && { q }) })
      // A search is a step of its own: Back leads to the years again. Years and filters are not.
      const search = !!q && !readAddress().q
      window.history[search ? 'pushState' : 'replaceState'](q && (search || window.history.state?.search) ? { search: true } : null, '', `?${address}`)
    }, 250)
    return () => clearTimeout(timer)
  }, [year, wanted, all, filters, sound, crate, q])
  useEffect(() => {
    const back = () => {
      const now = readAddress()
      setYear(now.year); setWanted(now.wanted); setAll(now.all); setFilters(now.filters); setCrate(now.crate); setQ(now.q)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  useEffect(() => { document.title = `${q || (genre ? `${genre.name} ${year}` : t('Browse through time'))} · Disco World` }, [q, genre, year, lang])
  useEffect(() => { document.documentElement.lang = lang }, [lang])

  // "Back to the years" leaves with its search: a keyboard goes on from the year.
  const searched = useRef(false)
  useEffect(() => {
    const left = searched.current && !q
    searched.current = !!q
    if (!left) return
    const timer = setTimeout(() => { if (document.activeElement === document.body) wall.current?.querySelector('h2').focus({ preventScroll: true }) })
    return () => clearTimeout(timer)
  }, [q])

  useEffect(() => {
    const press = (e) => {
      if (e.target.closest?.('dialog') || /INPUT|SELECT/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return
      const way = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
      if (way && !q) {
        // The record that holds the focus leaves with its year.
        if (e.target.closest?.('.tiles')) wall.current.querySelector('h2').focus({ preventScroll: true })
        go(year + way)
      }
      if (e.key === ' ' && e.target.tagName !== 'BUTTON' && usePlayer.getState().track) { e.preventDefault(); if (!e.repeat) toggle() }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [year, q, go])

  if (failed) return <p className="time-note" role="alert">{t('The years did not load. Reload the page to try again.')}</p>
  const first = list.find((r) => firstOf(r, gone))
  // On a phone it stands at the end of the filters, elsewhere beside the title (time.css).
  const onMap = genre && !NOT_ON_MAP.test(slug) && <a className="quiet on-map" href={`/?genre=${encodeURIComponent(slug)}`}>{t('On the map')}</a>
  const nothing = t('Nothing here in {year}. Move along the line, or take another genre.', { year })

  return (
    <main className="time" data-playing={playing ? '' : undefined}>
      <header className="time-top">
        <a className="time-home" href="/">Disco World</a>
        <h1>{t('Browse through time')}</h1>
        <Search value={q} onChange={dig} />
      </header>

      {q ? <Results key={q} q={q} dig={dig} open={open} /> : (
        <>
          <section className="stage" aria-label={t('Years')}>
            <p className="year" aria-hidden="true">{year}</p>
            <p className="total">{data ? t('{n} records, {first} to {last}', { n: count(data.total), first: data.first, last: data.last }) : ' '}</p>
            {data && <Ridges families={families} first={data.first} last={data.last} year={year} active={genre?.family} onYear={go} onFamily={toFamily} />}
            <div className="steps">
              <button type="button" aria-label={t('One year back')} onClick={() => go(year - 1)}>‹</button>
              {data && <input type="range" aria-label={t('Year')} min={data.first} max={data.last} value={year} onChange={(e) => go(Number(e.target.value))} />}
              <button type="button" aria-label={t('One year on')} onClick={() => go(year + 1)}>›</button>
            </div>
          </section>
          <nav ref={genres} aria-label={t('Genres')} style={{ '--hue': family?.hue }}>
            {siblings.map((g) => (
              <button type="button" key={g.slug} aria-pressed={g === genre} onClick={() => setWanted(g.slug)}>{g.name} <small>{count(g.counts[at])}</small></button>
            ))}
          </nav>
          <section className="wall" ref={wall} style={{ '--hue': family?.hue }}>
            <div className="wall-head">
              <h2 tabIndex={-1}>{genre ? `${genre.name} · ${year}` : ' '}</h2>
              {first && (
                <button type="button" className="play-year" onClick={() => usePlayer.getState().play(first, firstOf(first, gone), list)}>
                  <PlayIcon />{t('Play {year}', { year })}
                </button>
              )}
              {onMap}
              <div className="kinds">
                <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>{t('To hear first')} {chosen.length > 0 && !narrowed && <small>{shown.length}</small>}</button>
                <button type="button" aria-pressed={all} onClick={() => setAll(true)}>{t('Every pressing')} {pressings > 0 && <small>{count(pressings)}</small>}</button>
              </div>
            </div>
            <Filters left={left} sound={sound} stock={stock} onChange={(change) => setFilters((now) => ({ ...now, ...change }))}>
              <div className="views" role="group" aria-label={t('View')}>
                <button type="button" aria-pressed={!crate} onClick={() => setCrate(false)}>{t('Wall')}</button>
                <button type="button" aria-pressed={crate} onClick={() => setCrate(true)}>{t('Crate')}</button>
              </div>
              {onMap}
            </Filters>
            {crate && list.length > 0 && <Crate items={list} more={(all || narrowed) && pages.next && !pages.loading && !pages.failed ? pages.more : null} dig={dig} onYear={toYear} />}
            {crate && list.length > 0 ? null : all || narrowed ? <Pages pages={pages} open={(record) => open(record, pages.items)} empty={nothing} /> : (
              <>
                {choice.failed && <p className="time-note" role="alert">{t('These records did not load.')} <button type="button" onClick={choice.retry}>{t('Retry')}</button></p>}
                {choice.data && !shown.length && <p className="time-note">{nothing}</p>}
                <Tiles items={shown} open={(record) => open(record, shown)} />
                {pressings > shown.length && chosen.length > 0 && (
                  <button type="button" className="more" onClick={() => { setAll(true); wall.current.scrollIntoView() }}>{t('See every pressing ({n})', { n: count(pressings) })}</button>
                )}
              </>
            )}
          </section>
        </>
      )}

      <footer>
        <p>{t('Catalogue data: Discogs monthly files (CC0). Not affiliated with Discogs.')}</p>
        <p>
          <a href="/">{t('The map')}</a><a href="/legal">{t('Legal')}</a><a href="/privacy">{t('Privacy')}</a>
          <button type="button" lang={lang === 'fr' ? 'en' : 'fr'} onClick={() => setLang(lang === 'fr' ? 'en' : 'fr')}>{lang === 'fr' ? 'English' : 'Français'}</button>
        </p>
      </footer>
      <Sheet record={sheet?.record} list={sheet?.list} dig={dig} onYear={toYear} onClose={() => setSheet(null)} />
      <Dock open={open} />
    </main>
  )
}
