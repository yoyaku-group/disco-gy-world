// Owner: lot 2 (shop). The records of a stop, of a list, and those that answer a search.
import { useEffect, useRef, useState } from 'react'
import useStore from '../stores/useStore'
import useShopStore from '../stores/useShopStore'
import { shopApi } from '../lib/shopApi'
import { note } from '../lib/announce'
import { t } from '../lib/words'
import { recordOf, seen } from './seen'

const NONE = []
export const STOP_PAGE = 20
export const LIST_PAGE = 50
const OF_CITY = 8

const answer = (result) => {
  if (result.outcome !== 'answer' || !Array.isArray(result.data.items)) throw new Error(result.outcome)
  return result.data
}

/** One page of /in-stock. What it says is newer than what an earlier live answer said. */
async function page(params, signal) {
  const asked = Date.now()
  const data = answer(await shopApi.inStock(params, { signal }))
  seen(data.items)
  if (!data.stale) freshen(data.items, asked)
  return data
}

function freshen(records, asked) {
  const { offers } = useShopStore.getState()
  const old = records.filter((r) => offers[r.sku] && offers[r.sku].at < asked
    && (offers[r.sku].state !== r.state || offers[r.sku].price?.amount_minor !== r.price?.amount_minor))
  if (!old.length) return
  const next = { ...offers }
  for (const r of old) next[r.sku] = { state: r.state, price: r.price, reason: null, at: asked }
  useShopStore.setState({ offers: next })
}

/** The first record that can be heard stands in front. */
export function heardFirst(records) {
  const i = records.findIndex((r) => r.has_audio)
  return i > 0 ? [records[i], ...records.slice(0, i), ...records.slice(i + 1)] : records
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

/** Records named by their references: those already here are not asked again. */
async function named(skus, signal, fresh) {
  const found = await Promise.all(skus.map(async (sku) => {
    const known = recordOf(sku)
    // A record that arrived without a price is asked again: the price may be back.
    if (known?.price && !fresh) return known
    const result = await shopApi.record(sku, { signal })
    if (result.outcome === 'silent') {
      if (known) return known
      throw new Error('silent')
    }
    if (result.outcome !== 'answer' || !result.data.record) return known // sold and gone: what we had, if anything
    seen([result.data.record])
    return result.data.record
  }))
  return found.filter(Boolean)
}

async function load(stop, signal, fresh) {
  if (stop.kind === 'genre') {
    const data = await page({ genre: stop.id, state: 'buy', limit: STOP_PAGE }, signal)
    return { records: heardFirst(data.items), total: data.total, next: data.next }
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
    const data = await page({ q: stop.id, limit: 100 }, signal)
    const own = data.items.filter((r) => r[field].includes(stop.id))
    return { records: own.sort((a, b) => (b.state === 'buy') - (a.state === 'buy')) }
  }
  if (stop.kind === 'list') return { records: await named(stop.skus, signal, fresh) }
  return { records: NONE }
}

/** A link to one record that the list does not hold: say why. */
async function gone(stop) {
  const status = await shopApi.status()
  const known = status.outcome === 'answer' && !!status.data.catalogue?.updated_at
  const alone = stop.kind === 'list' && stop.id === 'record'
  if (alone && known) useStore.getState().home()
  // A note leaves when the screen changes: it is shown once the new screen stands.
  setTimeout(() => {
    if (known) note(t('That record is no longer in the shop.'))
    else note(t('The shop is not answering, so no prices right now. The music still plays.'))
  }, 100)
  return known
}

/**
 * The reference the address or the history asks for stays in the row, even when it
 * is sold or further down the list: coming back shows the same record.
 */
async function withAsked(stop, found, asked, index, before, signal) {
  if (!asked || found.records.some((r) => r.sku === asked)) return found
  let record = before.find((r) => r.sku === asked) ?? recordOf(asked)
  if (!record) {
    const result = await shopApi.record(asked, { signal })
    if (result.outcome === 'answer') record = result.data.record ?? null
    else if (result.outcome === 'refused') await gone(stop)
  }
  if (!record) return found
  seen([record])
  const records = [...found.records]
  records.splice(Math.min(index, records.length), 0, record)
  return { ...found, records }
}

/** { status: 'loading'|'ok'|'failed', records, total, more(), retry() } */
export function useStopRecords(stop) {
  const [tries, setTries] = useState(0)
  const epoch = useShopStore((s) => s.epoch)
  const [state, setState] = useState({ key: '', records: NONE })
  const latest = useRef(state)
  const asking = useRef(false)
  useEffect(() => { latest.current = state }, [state])
  // A list is made of its references; a place keeps its key while its row arrives.
  const key = stop ? [stop.kind, stop.id, stop.kind === 'list' ? stop.skus.join() : ''].join('|') : ''

  useEffect(() => {
    if (!key) return
    const given = new AbortController()
    const { stop: open, sku, index } = useStore.getState()
    // Only the row of the open place keeps the asked record: a strip does not.
    const asked = stop === open ? sku ?? (stop.kind === 'list' ? null : stop.skus[index]) : null
    const before = latest.current.key === key ? latest.current.records : NONE
    load(stop, given.signal, epoch > 0)
      .then((found) => withAsked(stop, found, asked, index, before, given.signal))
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
    if (now.key !== key || !now.next || stop?.kind !== 'genre' || asking.current) return
    asking.current = true
    try {
      const data = await page({ genre: stop.id, state: 'buy', limit: STOP_PAGE, cursor: now.next })
      setState((s) => {
        if (s.key !== key) return s
        const have = new Set(s.records.map((r) => r.sku))
        return { ...s, records: [...s.records, ...data.items.filter((r) => !have.has(r.sku))], next: data.next, total: data.total }
      })
    } catch { /* the row stays as it is: asked again at the next call */ }
    asking.current = false
  }

  return {
    status: current.status,
    records: current.records,
    total: current.total,
    more,
    retry: () => {
      setState({ key: '', records: NONE })
      setTries((n) => n + 1)
    },
  }
}

/** A full list of /in-stock, a page at a time: { status, records, total, more(), retry() }. */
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
    page({ genre, state: wanted, sort, limit: LIST_PAGE }, given.signal)
      .then((data) => setState({ key, status: 'ok', records: data.items, total: data.total, next: data.next }))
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
      setState((s) => (s.key === key ? { ...s, records: [...s.records, ...data.items], next: data.next } : s))
    } catch { /* asked again when the end comes near again */ }
    asking.current = false
  }

  return { ...current, more, retry: () => setTries((n) => n + 1) }
}

const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const wordsOf = (text) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * A name answers when it holds every word typed, or when every word of it was typed;
 * accents, capitals, spaces, hyphens and apostrophes do not count.
 */
export function answers(name, q) {
  const typed = wordsOf(q)
  const own = wordsOf(name)
  const glued = own.join('')
  return !!typed.length && !!own.length
    && (typed.every((w) => glued.includes(w)) || own.every((w) => typed.includes(w)))
}

const searches = new Map() // one call for everybody who asks the same words at once

function searchOnce(q, key) {
  if (!searches.has(key)) {
    const asked = Date.now()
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

/** { status, records, artists[], labels[], retry() } from one /api/search. */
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
        ? { q: text, tries, status: 'ok', records: result.data.records }
        : { q: text, tries, status: 'failed', records: NONE })
    }, 200)
    return () => { over = true; clearTimeout(timer) }
  }, [text, epoch, tries])

  const current = state.q === text && state.tries === tries ? state : { status: 'loading', records: NONE }
  const names = (field) => [...new Set(current.records.flatMap((r) => r[field]))]
    .filter((name) => name !== 'Various Artists' && answers(name, text))
  return {
    status: current.status,
    records: current.records,
    artists: names('artists'),
    labels: names('labels'),
    retry: () => setTries((n) => n + 1),
  }
}
