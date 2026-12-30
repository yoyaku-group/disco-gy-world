// "Browse through time": the catalogue year by year, and what each record sounds like.
// Data: /data/time/years.json (counts) and /data/time/<genre>.json (records), from the free
// monthly files of Discogs (packages/pipeline/time_map.py). No picture comes from Discogs.
import { useEffect, useMemo, useState } from 'react'
import YouTubeChoice from '../player/YouTubeChoice'
import useYouTube from '../player/youtube'
import { t, useLanguage } from '../lib/words'
import Ridges from './Ridges'

const number = (n) => n.toLocaleString('en-GB')
const read = async (file) => {
  const answer = await fetch(`/data/time/${file}.json`)
  if (!answer.ok) throw new Error(file)
  return answer.json()
}
const asked = new URLSearchParams(window.location.search)
const PAGE = 24
const PLAYER_MAY = ['autoplay', 'encrypted-media', 'picture-in-picture'].join(';')

function useRecords(slug) {
  const [state, setState] = useState({})
  useEffect(() => {
    if (!slug) return
    let alive = true
    read(`${slug.replace(/[^a-z0-9-]/g, '-')}`).then(
      (years) => alive && setState({ slug, years }),
      () => alive && setState({ slug, failed: true }),
    )
    return () => { alive = false }
  }, [slug])
  return state.slug === slug ? state : { loading: true }
}

function Card({ record, hue, playing, play }) {
  const [id, artist, title, label, country, versions, tracks] = record
  return (
    <li className="card" style={{ '--hue': hue }} data-on={tracks.some(([v]) => v === playing) || undefined}>
      <button type="button" className="disc" disabled={!tracks.length} aria-label={`Play ${title}, ${artist}`} onClick={() => play(tracks[0], record)}>
        <i style={{ '--turn': `${(id * 47) % 360}deg` }} />
      </button>
      <p>
        <b>{title}</b>
        <span>{artist}</span>
        <small>{[label, country, versions > 1 && `${versions} pressings`].filter(Boolean).join(' · ')}</small>
      </p>
      <ol>
        {tracks.map((track, i) => (
          <li key={track[0]}>
            <button type="button" aria-current={playing === track[0] || undefined} onClick={() => play(track, record)}><em>{i + 1}</em><span>{track[1]}</span></button>
          </li>
        ))}
        {!tracks.length && <li className="mute">Nothing to hear yet</li>}
      </ol>
    </li>
  )
}

export default function TimePage() {
  useLanguage()
  const [data, setData] = useState(null)
  const [year, setYear] = useState(Number(asked.get('y')) || 1988)
  const [slug, setSlug] = useState(asked.get('g') || 'house')
  const [most, setMost] = useState(PAGE)
  const [current, setCurrent] = useState(null)
  const answer = useYouTube((s) => s.answer)
  const allowed = answer?.choice === 'yes'
  useEffect(() => { read('years').then(setData, () => setData({ failed: true })) }, [])
  const records = useRecords(slug)

  const families = useMemo(() => data?.families?.map((family) => {
    const all = data.genres.filter((g) => g.family === family.id)
    const whole = all.find((g) => g.slug === `all-${family.id}`)
    const own = whole ? [whole] : all // one that holds every record of its family is enough
    return { ...family, counts: own[0].counts.map((_, i) => own.reduce((sum, g) => sum + g.counts[i], 0)) }
  }) ?? [], [data])
  const genre = data?.genres?.find((g) => g.slug === slug)
  const at = data?.first ? year - data.first : 0
  const siblings = genre ? data.genres.filter((g) => g.family === genre.family && g.counts[at] > 0).sort((a, b) => b.counts[at] - a.counts[at]) : []
  const family = families.find((f) => f.id === genre?.family)

  const go = (y) => {
    if (!data?.first) return
    setYear(Math.min(data.last, Math.max(data.first, y)))
    setMost(PAGE)
  }
  const toFamily = (id) => {
    const best = data.genres.filter((g) => g.family === id).sort((a, b) => b.counts[at] - a.counts[at])[0]
    setSlug(best.slug)
    setMost(PAGE)
  }
  const play = (track, record) => {
    setCurrent({ video: track[0], name: track[1], record })
    if (!allowed) useYouTube.getState().ask('video')
  }

  useEffect(() => {
    const timer = setTimeout(() => window.history.replaceState(null, '', `?y=${year}&g=${slug}`), 250)
    return () => clearTimeout(timer)
  }, [year, slug])
  useEffect(() => {
    const press = (e) => {
      if ((e.target.closest?.('dialog') || e.target.tagName === 'INPUT') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowRight') setYear((y) => Math.min(data?.last ?? y, y + 1))
      if (e.key === 'ArrowLeft') setYear((y) => Math.max(data?.first ?? y, y - 1))
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [data])

  if (data?.failed) return <p className="time-note" role="alert">The years did not load. Reload the page to try again.</p>
  const list = records.years?.[year] ?? []
  const total = genre?.counts[at] ?? 0

  return (
    <main className="time">
      <header>
        <p className="year" aria-hidden="true">{year}</p>
        <h1>{t('Browse through time')}</h1>
        <p>{data ? `${number(data.total)} records, ${data.first} to ${data.last}` : ' '}</p>
      </header>
      <section className="stage" aria-label="Years">
        {data && <Ridges families={families} first={data.first} last={data.last} year={year} active={genre?.family} onYear={go} onFamily={toFamily} />}
        <div className="steps">
          <button type="button" aria-label="One year back" onClick={() => go(year - 1)}>‹</button>
          <label>
            <span className="sr">Year</span>
            {data && <input type="range" min={data.first} max={data.last} value={year} onChange={(e) => go(Number(e.target.value))} />}
          </label>
          <button type="button" aria-label="One year on" onClick={() => go(year + 1)}>›</button>
        </div>
      </section>
      <nav aria-label="Genres" style={{ '--hue': family?.hue }}>
        {siblings.map((g) => (
          <button type="button" key={g.slug} aria-pressed={g.slug === slug} onClick={() => { setSlug(g.slug); setMost(PAGE) }}>{g.name} <small>{number(g.counts[at])}</small></button>
        ))}
      </nav>
      <section className="wall" aria-live="polite">
        <h2>{genre?.name} in {year} <small>{number(total)} {total === 1 ? 'record' : 'records'}{list.length > 0 && list.length < total && <>, the first {list.length} are here</>}</small></h2>
        {records.failed && <p className="time-note">These records did not load.</p>}
        {records.years && !list.length && <p className="time-note">Nothing here in {year}. Move along the line, or take another genre.</p>}
        <ul>
          {list.slice(0, most).map((record) => <Card key={record[0]} record={record} hue={family?.hue} playing={current?.video} play={play} />)}
        </ul>
        {list.length > most && <button type="button" className="more" onClick={() => setMost(most + PAGE)}>{t('Show more')}</button>}
      </section>
      <footer>
        <p>Catalogue data: Discogs monthly files (CC0). Not affiliated with Discogs. <a href="/legal">{t('Legal')}</a> <a href="/privacy">{t('Privacy')}</a></p>
      </footer>
      {current && allowed && (
        <aside className="now" aria-label="Playing">
          <iframe
            key={current.video}
            src={`https://www.youtube-nocookie.com/embed/${current.video}?autoplay=1&playsinline=1&rel=0`}
            title={current.name}
            allow={PLAYER_MAY}
            allowFullScreen
          />
          <p><b>{current.record[2]}</b><span>{current.record[1]}</span></p>
          <button type="button" aria-label="Close the player" onClick={() => setCurrent(null)}>×</button>
        </aside>
      )}
      <YouTubeChoice />
    </main>
  )
}
