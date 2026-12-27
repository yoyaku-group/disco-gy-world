// The records of a stop, of a list, and those that answer a search.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import useStore, { END } from '../stores/useStore'
import useShopStore, { nextTurn } from '../stores/useShopStore'
import { shopApi } from '../lib/shopApi'
import { note } from '../lib/announce'
import { t } from '../lib/words'
import { STOP_PAGE, heardFirst } from './front'
import { arrived, recordPath, rowPath, taken } from '../first'
import { endsWith, goesOnAfter, keepRow, recordOf, rowOf, seen } from './seen'

export { STOP_PAGE, heardFirst }

const NONE = []
export const LIST_PAGE = 50
const OF_CITY = 8

const answer = (result) => {
  if (result.outcome !== 'answer' || !Array.isArray(result.data.items)) throw new Error(result.outcome)
  return result.data
}

/** One page of /in-stock. What it says is newer than what an earlier live answer said. */
async function page(params, signal) {
  const asked = nextTurn()
  const data = answer(await shopApi.inStock(params, { signal }))
  seen(data.items)
  endsWith(params, data)
  if (!data.stale) freshen(data.items, asked)
  return data
}

function freshen(records, asked) {
  const { offers } = useShopStore.getState()
  const old = records.filter((r) => offers[r.sku] && !(offers[r.sku].turn > asked)
    && (offers[r.sku].state !== r.state || offers[r.sku].price?.amount_minor !== r.price?.amount_minor))
  if (!old.length) return
  const next = { ...offers }
  for (const r of old) next[r.sku] = { state: r.state, price: r.price, reason: null, at: performance.now(), turn: asked }
  useShopStore.setState({ offers: next })
}

/** The records of each list in turn, `most` different ones. */
export function inTurn(lists, most = OF_CITY) {
  const found = new Map()
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest && found.size < most; i += 1) {
    for (const list of lists) if (list[i] && found.size < most) found.set(list[i].sku, list[i])
  }
  return [...found.values()]
}

/** The shop no longer has this record: any other refusal says nothing about it. */
export const isGone = (result) => result.outcome === 'refused' && result.status === 404

const AT_ONCE = 100 // what one question to /records may hold

/**
 * Records asked by their references, in one question: a list of fifty asked one by one
 * is more than the server takes from one visitor.
 */
export async function askRecords(skus, signal) {
  const found = new Map()
  for (let i = 0; i < skus.length; i += AT_ONCE) {
    const result = await shopApi.records(skus.slice(i, i + AT_ONCE), { signal })
    if (result.outcome !== 'answer' || !Array.isArray(result.data.records)) throw new Error(result.outcome)
    seen(result.data.records)
    for (const record of result.data.records) found.set(record.sku, record)
  }
  return found
}

/** Records named by their references: those already here are not asked again. */
async function named(skus, signal, fresh) {
  // A record that arrived without a price is asked again: the price may be back.
  const found = await askRecords(skus.filter((sku) => fresh || !recordOf(sku)?.price), signal)
  // Sold and gone: what we had, if anything.
  return skus.map((sku) => found.get(sku) ?? recordOf(sku)).filter(Boolean)
}

/** The first `most` records of a list, or all of it: { records, total, next }. */
async function upTo(most, params, signal) {
  const found = new Map()
  let data = null
  do {
    data = await page({ ...params, ...(data && { cursor: data.next }) }, signal)
    for (const record of data.items) found.set(record.sku, record)
  } while (data.next && data.items.length && found.size < most)
  return { records: [...found.values()], total: data.total, next: data.next }
}

const EVERY = 1000

/** What /in-stock is asked for a row that goes on past the records here; null for a whole one. */
const listOf = (stop) => (stop?.kind === 'genre' ? { genre: stop.id, state: 'buy' }
  : stop?.sort ? { state: 'buy', sort: stop.sort } : null)
const pageOf = (stop) => (stop.sort ? LIST_PAGE : STOP_PAGE)

/** `index`: where the visitor was in the row. A reload brings the records before that one too. */
async function load(stop, signal, fresh, index) {
  if (stop.sort && !fresh && stop.skus.every(recordOf)) {
    // Opened from the list, which has just brought these.
    const rest = goesOnAfter(stop.sort, stop.skus[stop.skus.length - 1])
    if (rest) return { records: stop.skus.map(recordOf), ...rest }
  }
  if (listOf(stop)) {
    const most = Math.ceil((index + 1) / pageOf(stop)) * pageOf(stop)
    const found = await upTo(most, { ...listOf(stop), limit: Math.min(most, 100) }, signal)
    return stop.kind === 'genre' ? { ...found, records: heardFirst(found.records) } : found
  }
  if (stop.kind === 'city') {
    const cities = await useStore.getState().loadCities()
    if (!cities) throw new Error('no cities')
    const slugs = cities.cities.find((c) => c.id === stop.id)?.genres ?? []
    const lists = await Promise.all(slugs.map(async (genre) =>
      (await page({ genre, state: 'buy', limit: OF_CITY }, signal)).items))
    return { records: heardFirst(inTurn(lists)) }
  }
  if (stop.kind === 'artist' || stop.kind === 'label') {
    const field = stop.kind === 'artist' ? 'artists' : 'labels'
    const { records } = await upTo(EVERY, { q: stop.id, limit: 100 }, signal)
    const own = records.filter((r) => r[field].includes(stop.id))
    return { records: own.sort((a, b) => (b.state === 'buy') - (a.state === 'buy')) }
  }
  if (stop.kind === 'list') return { records: await named(stop.skus, signal, fresh) }
  return { records: NONE }
}

/** Now if this place is in front, else once the page over it is closed; never for a place that was left. */
function inFront(stop, run) {
  const look = () => {
    const now = useStore.getState()
    if (now.stop !== stop) return true
    if (!now.page) run()
    return !now.page
  }
  if (look()) return
  const end = useStore.subscribe(() => { if (look()) end() })
}

/** A link to one record that the list does not hold: say why. */
async function gone(stop, signal) {
  const status = await shopApi.status({ signal })
  const known = status.outcome === 'answer' && !!status.data.catalogue?.updated_at
  const alone = stop.kind === 'list' && stop.id === 'record'
  inFront(stop, () => {
    if (alone && known) useStore.getState().home()
    // A note leaves when the screen changes: it is shown once the new screen stands.
    setTimeout(() => {
      if (known) note(t('That record is no longer in the shop.'))
      else note(t('The shop is not answering, so no prices right now. The music still plays.'))
    }, 100)
  })
}

/**
 * The reference the address or the history asks for stays in the row, even when it
 * is sold or further down the list: coming back shows the same record.
 */
async function withAsked(stop, found, asked, index, before, signal) {
  if (!asked) return found
  if (found.records.some((r) => r.sku === asked)) {
    taken(recordPath(asked)) // read with the page too (first.js): its answer grows old
    return found
  }
  let record = before.find((r) => r.sku === asked) ?? recordOf(asked)
  if (!record) {
    const result = await shopApi.record(asked, { signal })
    if (result.outcome === 'answer') record = result.data.record ?? null
    else if (isGone(result)) await gone(stop, signal)
  }
  if (!record) return found
  seen([record])
  const records = [...found.records]
  records.splice(Math.min(index, records.length), 0, record)
  return { ...found, records }
}

/** The first row of a genre, read before the app arrived (first.js): there is nothing to wait for. */
function firstRow(stop, asked, index) {
  if (!stop || stop.kind !== 'genre' || stop.sort || index) return null
  const data = arrived(rowPath(stop.id))
  if (!data || !Array.isArray(data.items)) return null
  const records = heardFirst(data.items)
  const total = data.total ?? records.length
  if (asked && !records.some((r) => r.sku === asked)) {
    // A shared record from further down its genre: it stands in front, when it is here too.
    const record = arrived(recordPath(asked))?.record
    if (!record) return null
    records.unshift(record)
    taken(recordPath(asked))
  }
  taken(rowPath(stop.id))
  return { records, total, next: data.next ?? null, stale: data.stale }
}

/** { status: 'loading'|'ok'|'failed', records, total, goesOn, more(), retry() } */
export function useStopRecords(stop) {
  const [tries, setTries] = useState(0)
  const epoch = useShopStore((s) => s.epoch)
  // A list is made of its references; a row that goes on keeps its key while it arrives.
  const key = stop ? [stop.kind, stop.id, stop.kind === 'list' ? stop.sort ?? stop.skus.join() : ''].join('|') : ''
  const came = useRef(null) // the row that came with the page, until the shop's store has heard of it
  const [state, setState] = useState(() => {
    const { stop: open, sku, index } = useStore.getState()
    const here = stop && stop === open
    const asked = here ? sku ?? (stop.kind === 'list' ? null : stop.skus?.[index]) : null
    const row = firstRow(stop, asked, here && index !== END ? index ?? 0 : 0)
    came.current = row
    if (row) return { key, of: stop.id, status: 'ok', records: row.records, total: row.total, next: row.next }
    // A place opened again shows what it had, while the shop is asked again: never without the
    // record that was tapped, for another one would stand in front in its place.
    const had = rowOf(key)
    return had && (!asked || had.records.some((r) => r.sku === asked)) ? had : { key: '', records: NONE }
  })
  const latest = useRef(state)
  const asking = useRef(false)
  useEffect(() => {
    latest.current = state
    if (state.status === 'ok') keepRow(state.key, state)
  }, [state])

  // Layout: the screens below ask the shop for the tracks of this record in their own effects.
  useLayoutEffect(() => {
    if (!key) return
    // The row came with the page: no second screen, and nothing to ask again.
    if (came.current) {
      const { records, stale } = came.current
      came.current = null
      seen(records)
      if (!stale) freshen(records, nextTurn())
      if (!tries && !epoch) return
    }
    const given = new AbortController()
    const { stop: open, sku, index } = useStore.getState()
    // Only the row of the open place keeps the asked record: a strip does not.
    const here = stop === open
    const asked = here ? sku ?? (stop.kind === 'list' ? null : stop.skus[index]) : null
    const before = latest.current.key === key ? latest.current.records : NONE
    load(stop, given.signal, epoch > 0, here && index !== END ? index : 0)
      .then((found) => {
        // The visitor may have gone on in the row while the answer was on its way.
        const now = useStore.getState()
        const moved = here && now.sku && now.index !== index && now.stop?.kind === stop.kind && now.stop.id === stop.id
        const front = moved ? now : { sku: asked, index }
        const had = latest.current.key === key ? latest.current.records : NONE
        return withAsked(stop, found, front.sku, front.index, had, given.signal)
      })
      .then(({ records, total = records.length, next = null }) => {
        if (given.signal.aborted) return
        // A link to one record: it waits for the catalogue rather than show an empty place.
        if (!records.length && stop.kind === 'list' && stop.id === 'record') return
        setState({ key, of: stop.id, status: 'ok', records, total, next })
      })
      .catch(() => {
        // A list that was there stays there.
        if (!given.signal.aborted && !before.length) setState({ key, status: 'failed', records: NONE, total: 0 })
      })
    return () => given.abort()
    // `key` says when the stop is another one, `epoch` when prices are back.
  }, [key, tries, epoch]) // eslint-disable-line react-hooks/exhaustive-deps

  // The row of a list is set from its records: the same ones are not loaded twice.
  const shown = !!key && (state.key === key || (stop.kind === 'list' && state.status === 'ok'
    && state.of === stop.id && stop.skus.join() === state.records.map((r) => r.sku).join()))
  const current = shown ? state : { status: 'loading', records: NONE, total: 0 }

  const more = async () => {
    const now = latest.current
    if (now.key !== key || !now.next || !listOf(stop) || asking.current) return
    asking.current = true
    try {
      const data = await page({ ...listOf(stop), limit: pageOf(stop), cursor: now.next })
      setState((s) => {
        if (s.key !== key) return s
        const have = new Set(s.records.map((r) => r.sku))
        const others = data.items.filter((r) => !have.has(r.sku))
        return { ...s, records: [...s.records, ...(stop.kind === 'genre' ? heardFirst(others) : others)], next: data.next, total: data.total }
      })
    } catch { /* the row stays as it is: asked again at the next call */ }
    asking.current = false
  }

  return {
    status: current.status,
    records: current.records,
    total: current.total,
    goesOn: !!current.next, // the place holds more records than those here
    more,
    retry: () => {
      setState({ key: '', records: NONE })
      setTries((n) => n + 1)
    },
  }
}

/**
 * A full list of /in-stock, a page at a time: { status, records, total, next, missed, more(), retry() }.
 * `missed`: the page after these records did not come. more() asks for it again.
 */
export function useList({ genre, state: wanted, sort }) {
  const [tries, setTries] = useState(0)
  const epoch = useShopStore((s) => s.epoch)
  const [state, setState] = useState({ key: '' })
  const latest = useRef(state)
  const asking = useRef(false)
  useEffect(() => { latest.current = state }, [state])
  const key = [genre, wanted, sort, tries].join('|')

  useEffect(() => {
    const given = new AbortController()
    // Read again after a silence: as many records as are here, the visitor stands among them.
    const here = latest.current.key === key ? latest.current.records.length : 0
    upTo(Math.max(here, 1), { genre, state: wanted, sort, limit: LIST_PAGE }, given.signal)
      .then((data) => setState({ key, status: 'ok', records: data.records, total: data.total, next: data.next }))
      .catch(() => {
        if (given.signal.aborted || latest.current.key === key) return
        setState({ key, status: 'failed', records: NONE, total: 0 })
      })
    return () => given.abort()
  }, [key, epoch]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = state.key === key ? state : { status: 'loading', records: NONE, total: 0 }

  const more = async () => {
    const now = latest.current
    if (now.key !== key || !now.next || asking.current) return
    asking.current = true
    try {
      const data = await page({ genre, state: wanted, sort, limit: LIST_PAGE, cursor: now.next })
      setState((s) => (s.key === key ? { ...s, records: [...s.records, ...data.items], next: data.next, missed: false } : s))
    } catch { // asked again while the end stays near
      setState((s) => (s.key === key ? { ...s, missed: true } : s))
    }
    asking.current = false
  }

  /** What did not come, again: the page after these records, or the whole list. */
  const retry = () => {
    if (!current.missed) return setTries((n) => n + 1)
    setState((s) => ({ ...s, missed: false }))
    more()
  }

  return { ...current, more, retry }
}

/** No record is on its way to a list of useList: what stands under it may show, nothing will push it away. */
export const isSettled = (list) => list.status !== 'loading' && (!list.next || list.missed)

const searches = new Map() // one call for everybody who asks the same words at once

function searchOnce(q, key) {
  if (!searches.has(key)) {
    const asked = nextTurn()
    searches.set(key, shopApi.search(q).then((result) => {
      if (result.outcome === 'answer' && !Array.isArray(result.data.records)) return { outcome: 'silent' }
      if (result.outcome === 'answer') {
        seen(result.data.records)
        freshen(result.data.records.filter((r) => r.price), asked)
      }
      // Kept for the parts of one screen only: the next search asks again.
      setTimeout(() => searches.delete(key), 1000)
      return result
    }))
  }
  return searches.get(key)
}

/** { status, records, cut (more than these answer), retry() } from one /api/search. */
export function useRecordSearch(q) {
  const [tries, setTries] = useState(0)
  const epoch = useShopStore((s) => s.epoch)
  const [state, setState] = useState({ q: '' })
  const text = q.trim()

  useEffect(() => {
    if (!text) return
    let over = false
    const timer = setTimeout(async () => {
      const result = await searchOnce(text, [text, epoch, tries].join('|'))
      if (over) return
      setState(result.outcome === 'answer'
        ? { q: text, tries, status: 'ok', records: result.data.records, cut: !!result.data.more_records }
        : { q: text, tries, status: 'failed', records: NONE })
    }, 200)
    return () => { over = true; clearTimeout(timer) }
  }, [text, epoch, tries])

  const current = state.q === text && state.tries === tries ? state : { status: 'loading', records: NONE }
  return { status: current.status, records: current.records, cut: !!current.cut, retry: () => setTries((n) => n + 1) }
}
