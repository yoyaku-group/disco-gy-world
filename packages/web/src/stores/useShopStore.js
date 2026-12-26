// Owner: lot 2 (shop). What can be bought right now, the basket, and the way to yoyaku.io.
//
// Read `health` before `mode`. Silent starts when the live check gets no answer and ends
// only when the live check answers again; an old catalogue ('stale') ends when status
// says so. Nothing is ever added to a cart from here: the visitor leaves for the
// handoff address, with record ids only.
import { create } from 'zustand'
import { shopApi } from '../lib/shopApi'
import { announce } from '../lib/announce'
import { pulse } from '../lib/pulse'
import { t } from '../lib/words'
import useStore from './useStore'
import { handoffUrl } from '../shop/handoff'
import { viewOf } from '../shop/offer'
import { seen, skuOf } from '../shop/seen'

export const PREVIEW_KEY = 'world-preview-key'
export const BASKET_KEY = 'world-basket'
export const SENT_KEY = 'world-sent'
export const MOST = 20
const SENT_FOR = 30 * 24 * 3600 * 1000
const EVERY = 60_000
const RETRY = [15_000, 30_000, 60_000]
const PER_CHECK = 20
const STILL = 2500 // "Still checking"
const LEAVING = 15_000 // the order form did not come: the button is given back

// ---- the two lists kept on this device. Read again before every write: another tab
// may have changed them. Damaged content counts as empty.
const memory = {} // for a browser that refuses to store

function readList(key, valid) {
  let text
  try { text = localStorage.getItem(key) } catch { return memory[key] ?? [] }
  try {
    const list = JSON.parse(text)
    return Array.isArray(list) ? list.filter(valid) : []
  } catch {
    return []
  }
}

function writeList(key, list) {
  memory[key] = list
  try { localStorage.setItem(key, JSON.stringify(list)) } catch { /* for this page only */ }
  return list
}

const isLine = (l) => Number.isInteger(l?.id) && typeof l.sku === 'string'
  && typeof l.title === 'string' && Array.isArray(l.artists)
const isSent = (s) => Number.isInteger(s?.id) && Date.now() - Date.parse(s.at) < SENT_FOR

const readBasket = () => {
  const lines = readList(BASKET_KEY, isLine).slice(0, MOST)
  seen(lines)
  return lines
}
const readSent = () => readList(SENT_KEY, isSent)

const previewKey = () => {
  try { return localStorage.getItem(PREVIEW_KEY) } catch { return null }
}
/** What this device may do: a preview without its key is no purchase at all. */
const allowed = (shopMode) => (shopMode === 'preview' && !previewKey() ? 'off' : shopMode)

/** Counts as before keep the old object: the map draws again only when they change. */
const kept = (before, now) => (Object.keys(before).length === Object.keys(now).length
  && Object.keys(now).every((slug) => before[slug] === now[slug]) ? before : now)

const differs = (a, b) => !!a && !!b && (a.amount_minor !== b.amount_minor || a.currency !== b.currency)

// ---- what is not drawn: timers, the ids on screen, the attempt under way
const watched = new Set() // lists of ids
let lastAsked = []
let attempt = 0
let stillTimer
let leavingTimer
let retryTimer
let retries = 0

/** The ids on screen: they are asked again when the shop has been silent. Returns the end. */
export function watch(ids) {
  const entry = [...ids]
  watched.add(entry)
  return () => watched.delete(entry)
}
const onScreen = () => [...new Set([...watched].flat())].slice(0, PER_CHECK)

export const FIRST = {
  mode: 'off', // what this device may do: 'on' | 'preview' | 'off'
  shopMode: 'off', // what the API said
  ready: false, // status or the live check has answered once
  failed: false, // the first status did not arrive
  health: 'ok', // 'ok' | 'stale' | 'silent'
  silent: false,
  stale: false,
  updatedAt: null, // of the catalogue
  epoch: 0, // goes up when prices come back: lists are read again
  total: null, // records that can be bought now (`on_sale`)
  counts: {}, // { genre slug: records that can be bought now }
  unplaced: 0,
  offers: {}, // { sku: { state, reason, price, at } } as last heard
  basket: [], // records, 20 at most (world-basket)
  sent: [], // [{ id, at }] (world-sent)
  out: false, // lines were taken out: Undo stands
  taken: null, // { lines: [[position, line]], sent, top }
  checking: false,
  slow: false,
  target: null, // the reference being checked, or 'basket'
  notice: null, // null | { kind: 'price'|'gone'|'failed'|'full', sku, was }
}

const useShopStore = create((set, get) => {
  /** Apply a change of what was heard, and read `mode` and `health` from it. */
  const judge = (patch) => set((now) => {
    const next = { ...now, ...patch }
    const health = next.silent ? 'silent' : next.stale ? 'stale' : 'ok'
    const back = now.ready && ((health === 'ok' && now.health !== 'ok')
      || (!now.updatedAt && !!next.updatedAt))
    return {
      ...patch,
      health,
      mode: allowed(next.shopMode),
      ...(back && { epoch: now.epoch + 1, ...(now.notice?.kind === 'failed' && { notice: null }) }),
    }
  })

  function retryLater() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => {
      if (!get().silent) return
      if (document.hidden) return retryLater()
      const ids = onScreen()
      get().check(ids.length ? ids : lastAsked)
    }, RETRY[Math.min(retries, RETRY.length - 1)])
    retries += 1
  }

  function goSilent() {
    if (!get().silent) retries = 0
    judge({ silent: true, ready: true })
    retryLater()
  }

  function begin(target) {
    attempt += 1
    set({ checking: true, slow: false, target, notice: null, out: false, taken: null })
    announce(t('Checking stock'))
    clearTimeout(stillTimer)
    stillTimer = setTimeout(() => {
      set({ slow: true })
      announce(t('Still checking'))
    }, STILL)
    return attempt
  }

  function end() {
    clearTimeout(stillTimer)
    clearTimeout(leavingTimer)
    set({ checking: false, slow: false, target: null })
  }

  /** Give up the attempt under way: the visitor went elsewhere. */
  function cancel() {
    attempt += 1
    end()
  }

  /** Nothing was sent: say why, and count it. */
  function refused(notice = null) {
    if (notice) set({ notice })
    pulse('handoff_refused')
  }

  /** Same tab, after what was sent is written down. The button stays busy until the page is gone. */
  function leave(ids, handoff, target) {
    const at = new Date().toISOString()
    const sent = writeList(SENT_KEY, [
      ...readSent().filter((s) => !ids.includes(s.id)), ...ids.map((id) => ({ id, at })),
    ])
    set({ sent, checking: true, target })
    pulse('handoff')
    window.location.assign(handoffUrl(handoff, ids, get().mode === 'preview' ? previewKey() : null))
    leavingTimer = setTimeout(end, LEAVING)
  }

  /** Take out the lines that `is` picks; Undo stands where they were, or above (`top`). */
  function drop(is, top) {
    const basket = readBasket()
    const lines = basket.map((line, i) => [i, line]).filter(([, line]) => is(line))
    if (!lines.length) return set({ basket })
    const ids = lines.map(([, line]) => line.id)
    const sent = readSent()
    set({
      basket: writeList(BASKET_KEY, basket.filter((l) => !ids.includes(l.id))),
      sent: writeList(SENT_KEY, sent.filter((s) => !ids.includes(s.id))),
      out: true,
      taken: { lines, sent: sent.filter((s) => ids.includes(s.id)), top },
      notice: null,
    })
  }

  return {
    ...FIRST,
    basket: readBasket(),
    sent: readSent(),

    /** Read status and counts now, then each minute while the page is visible. Returns stop. */
    start: () => {
      let stopped = false
      let readAt = 0
      const read = async () => {
        if (document.hidden) return
        readAt = Date.now()
        const [status, genres] = await Promise.all([shopApi.status(), shopApi.genres()])
        if (stopped) return
        // An answer that is not the one of the contract is no answer.
        if (status.outcome !== 'answer' || !status.data.catalogue) {
          if (!get().ready) set({ failed: true })
          return
        }
        const { mode, catalogue } = status.data
        judge({
          ready: true,
          failed: false,
          shopMode: mode,
          stale: !!(catalogue.stale && catalogue.updated_at),
          updatedAt: catalogue.updated_at,
          total: catalogue.on_sale ?? null,
          ...(genres.outcome === 'answer' && genres.data.counts && { counts: kept(get().counts, genres.data.counts), unplaced: genres.data.unplaced }),
        })
      }
      const stored = () => set({ basket: readBasket(), sent: readSent() })
      const again = () => {
        read()
        const ids = onScreen()
        if (ids.length) get().check(ids)
      }

      stored()
      read()
      const timer = setInterval(read, EVERY)

      const listeners = [
        [document, 'visibilitychange', () => { if (!document.hidden && Date.now() - readAt > EVERY) read() }],
        // Back from yoyaku.io with the page as it was left: nothing is under way any more.
        [window, 'pageshow', (event) => {
          if (!event.persisted) return
          cancel()
          stored()
          again()
        }],
        [window, 'storage', (event) => {
          if (event.key === null || event.key === BASKET_KEY || event.key === SENT_KEY) stored()
          if (event.key === null || event.key === PREVIEW_KEY) judge({})
        }],
        [window, 'offline', () => { if (get().mode !== 'off') goSilent() }],
        [window, 'online', again],
      ]
      for (const [on, name, run] of listeners) on.addEventListener(name, run)

      // A notice about a purchase, and a check under way, belong to one screen.
      const screen = ({ stop, index, sku, page }) =>
        `${stop?.kind}:${stop?.id}:${stop ? stop.skus[index] ?? sku : ''}|${page?.name}:${page?.id}`
      const unfollow = useStore.subscribe((now, before) => {
        if (screen(now) === screen(before)) return
        const { checking, target, notice } = get()
        const stillThere = target === 'basket' ? now.page?.name === 'basket'
          : !now.page && now.stop?.skus[now.index] === target
        if (checking && !stillThere) cancel()
        if (notice) set({ notice: null })
        if (before.page?.name === 'basket' && now.page?.name !== 'basket') get().forget()
      })

      return () => {
        stopped = true
        clearInterval(timer)
        clearTimeout(retryTimer)
        unfollow()
        for (const [on, name, run] of listeners) on.removeEventListener(name, run)
      }
    },

    /**
     * State and price of these ids, asked to the shop itself (20 at a time).
     * { ok: true, items: Map by id, handoff }, { ok: false } when it did not answer,
     * or null when there is nothing to ask.
     */
    check: async (ids) => {
      const wanted = [...new Set(ids.map(Number))].filter(Number.isInteger)
      const { ready, mode, health } = get()
      if (!wanted.length || (ready && mode === 'off' && health === 'ok')) return null
      lastAsked = wanted.slice(0, PER_CHECK)
      const parts = []
      for (let i = 0; i < wanted.length; i += PER_CHECK) parts.push(wanted.slice(i, i + PER_CHECK))
      const answers = await Promise.all(parts.map((part) => shopApi.live(part)))
      if (answers.some((a) => a.outcome !== 'answer')) {
        goSilent()
        return { ok: false }
      }
      // An answer without its list says nothing: nothing is learnt from it.
      if (answers.some((a) => !Array.isArray(a.data.items))) return { ok: false }
      const items = new Map()
      const offers = { ...get().offers }
      const at = Date.now()
      for (const { data } of answers) {
        for (const item of data.items) {
          items.set(item.id, item)
          const sku = item.sku ?? skuOf(item.id)
          if (sku) offers[sku] = { state: item.state, reason: item.reason, price: item.price, at }
        }
      }
      clearTimeout(retryTimer)
      const last = answers[answers.length - 1].data
      judge({ offers, silent: false, ready: true, failed: false, shopMode: last.mode })
      return { ok: true, items, handoff: last.handoff }
    },

    /** One tap: ask the shop, then leave with this record if nothing has changed. */
    buy: async (record) => {
      if (get().checking) return
      const shown = viewOf(record, get())
      if (shown.kind !== 'buy') return
      seen([record])
      const mine = begin(record.sku)
      const result = await get().check([record.id])
      if (mine !== attempt) return // the visitor went elsewhere
      end()
      const { sku } = record
      if (result && !result.ok) goSilent() // no usable answer to a tap is silence
      if (!result?.ok) return refused(result && { kind: 'failed', sku, was: null })
      const now = viewOf(record, get())
      if (now.kind === 'off' || now.kind === 'silent') return refused()
      if (now.kind !== 'buy') return refused({ kind: 'gone', sku, was: null })
      if (differs(shown.price, now.price)) {
        announce(t('The price has changed'))
        return refused({ kind: 'price', sku, was: shown.price })
      }
      leave([record.id], result.handoff, sku)
    },

    /**
     * The whole basket in one tap. `shown` is what the page counts in its total, a Map of
     * id to price: those records go, at those prices, and nothing else.
     */
    buyAll: async (shown) => {
      if (get().checking) return
      const basket = readBasket()
      set({ basket })
      const { mode, health } = get()
      if (!basket.length || mode === 'off' || health !== 'ok') return
      const mine = begin('basket')
      const result = await get().check(basket.map((l) => l.id))
      if (mine !== attempt) return
      end()
      if (result && !result.ok) goSilent()
      if (!result?.ok) return refused()
      if (get().mode === 'off' || get().health !== 'ok') return refused()
      const lines = readBasket()
      const ok = lines.filter((l) => result.items.get(l.id)?.state === 'buy')
      const asShown = ok.every((l) => shown.has(l.id) && !differs(shown.get(l.id), result.items.get(l.id).price))
        && [...shown.keys()].every((id) => ok.some((l) => l.id === id))
      if (!asShown || !ok.length) {
        set({ basket: lines })
        announce(t('Your basket has changed'))
        return refused()
      }
      set({
        basket: writeList(BASKET_KEY, lines.map((l) =>
          (ok.includes(l) ? { ...l, price: result.items.get(l.id).price } : l))),
      })
      leave(ok.map((l) => l.id), result.handoff, 'basket')
    },

    add: (record) => {
      const shown = viewOf(record, get())
      const basket = readBasket()
      if (basket.some((l) => l.id === record.id) || shown.kind !== 'buy') return set({ basket })
      seen([record])
      if (basket.length >= MOST) return set({ basket, notice: { kind: 'full', sku: record.sku, was: null } })
      const { id, sku, title, artists, image } = record
      const next = writeList(BASKET_KEY, [...basket, { id, sku, title, artists, price: shown.price, image }])
      set({ basket: next, notice: null, out: false, taken: null })
      pulse('basket_add')
      announce(next.length === 1 ? t('In your basket, 1 record') : t('In your basket, {n} records', { n: next.length }))
    },

    remove: (sku) => drop((line) => line.sku === sku, false),
    empty: () => drop(() => true, true),
    takeOutSent: () => {
      const sent = new Set(readSent().map((s) => s.id))
      drop((line) => sent.has(line.id), true)
    },

    /** Lines and their sent marks come back where they were. */
    undo: () => {
      const { taken } = get()
      if (!taken) return
      const basket = readBasket()
      for (const [at, line] of taken.lines) {
        if (!basket.some((l) => l.id === line.id)) basket.splice(Math.min(at, basket.length), 0, line)
      }
      const sent = readSent()
      set({
        basket: writeList(BASKET_KEY, basket.slice(0, MOST)),
        sent: writeList(SENT_KEY, [...sent, ...taken.sent.filter((s) => !sent.some((x) => x.id === s.id))]),
        out: false,
        taken: null,
      })
      announce(basket.length === 1 ? t('In your basket, 1 record') : t('In your basket, {n} records', { n: basket.length }))
    },

    /** Undo leaves with the page it stood on. */
    forget: () => set({ out: false, taken: null }),

    /** When this id was last sent to the shop, or null. */
    sentAt: (id) => get().sent.find((s) => s.id === id)?.at ?? null,

    setPreview: (key) => {
      try {
        if (key) localStorage.setItem(PREVIEW_KEY, key)
        else localStorage.removeItem(PREVIEW_KEY)
      } catch { /* no storage: no preview */ }
      judge({})
    },
  }
})

export default useShopStore
