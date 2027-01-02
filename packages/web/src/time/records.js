// What the page of the years shows, from its two sources, in one form:
// { id, title, artist, label, year, note, picture, tracks: [{ video, name }], forSale }
//   /data/time/<genre>.json   the 48 records to hear first of every year (packages/pipeline/time_map.py)
//   /api/v1/releases          every pressing, page by page (docs/world-v1.md)
import { useCallback, useEffect, useRef, useState } from 'react'
import { firstLanguage, t } from '../lib/words'
import { countryName } from './countries'
import { formatName } from './formats'

export const PAGE = 48
/** A genre or a family with fewer records than this in a year is not there at all. */
export const ENOUGH = 10

export async function read(address, signal) {
  const answer = await fetch(address, { signal })
  if (!answer.ok) throw new Error(`${answer.status} ${address}`)
  return answer.json()
}

const line = (...parts) => parts.filter(Boolean).join(' · ')

/** The square made by our own server from the still of a video: of these, the first that shows the record (packages/api/pictures.py). */
export const pictureOf = ([video, ...others]) => (video
  ? `/api/v1/pictures/${video}.webp${others.length ? `?or=${others.slice(0, 3)}` : ''}`
  : null)

/** Discogs writes "Not On Label (… Self-released)" where there is no label: nothing to say to a visitor. */
export const labelOf = (label) => (label?.startsWith('Not On Label') ? '' : label)

export const fromChoice = (year) => ([id, artist, title, label, country, pressings, tracks]) => ({
  id, artist, title, label: labelOf(label), year, picture: pictureOf(tracks.map(([video]) => video)),
  note: line(countryName(country, firstLanguage()), pressings > 1 && t('{n} pressings', { n: pressings })),
  tracks: tracks.map(([video, name]) => ({ video, name })),
})

export const fromArchive = (item) => ({
  id: item.id, artist: item.artist, title: item.title, label: labelOf(item.label), year: item.year,
  picture: item.shop?.image?.large || item.shop?.image?.thumb || pictureOf(item.videos.map(({ id }) => id)),
  note: line(item.catno !== 'none' && item.catno, countryName(item.country, firstLanguage()), formatName(item.format)),
  tracks: item.videos.slice(0, 4).map(({ id, title }) => ({ video: id, name: title })),
  forSale: item.shop?.state === 'buy',
})

export const releases = (fields) => `/api/v1/releases?${new URLSearchParams(
  Object.entries({ ...fields, limit: PAGE }).filter(([, value]) => value !== undefined && value !== ''))}`

/**
 * An answer that follows its address; the one before is dropped. `wait` spares the archive the
 * years that a drag only passes through.
 */
export function useAnswer(address, wait = 0) {
  const [state, setState] = useState({})
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!address) return
    const stop = new AbortController()
    const timer = setTimeout(() => read(address, stop.signal).then(
      (data) => setState({ address, data }),
      () => stop.signal.aborted || setState({ address, failed: true }),
    ), wait)
    return () => { clearTimeout(timer); stop.abort() }
  }, [address, wait, again])
  const retry = () => { setState({}); setAgain(again + 1) }
  return state.address === address ? { ...state, retry } : {}
}

/** Every record behind an address of the archive, one page after another. */
export function usePages(address) {
  const [state, setState] = useState({ items: [] })
  const asked = useRef(null)
  const more = useCallback((from) => {
    asked.current?.abort()
    const stop = new AbortController()
    asked.current = stop
    setState((s) => ({ ...s, address, failed: false, loading: true, items: from ? s.items : [] }))
    read(from ? `${address}&cursor=${from}` : address, stop.signal).then(
      ({ items, next }) => setState((s) => {
        const known = new Set(s.items.map((r) => r.id))
        return { address, next, items: [...s.items, ...items.filter((r) => !known.has(r.id)).map(fromArchive)] }
      }),
      () => stop.signal.aborted || setState((s) => ({ ...s, loading: false, failed: true })),
    )
  }, [address])
  useEffect(() => {
    if (!address) return
    const timer = setTimeout(more, 250)
    return () => { clearTimeout(timer); asked.current?.abort() }
  }, [address, more])
  if (state.address !== address) return { items: [], loading: true }
  return { ...state, more: () => more(state.next) }
}
