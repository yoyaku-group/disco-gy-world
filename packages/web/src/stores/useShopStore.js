// What can be bought right now, the basket, and the way to yoyaku.io.
//
// Read `health` before `mode`. Silent starts when the live check gets no answer and ends
// only when the live check answers again; an old catalogue ('stale') ends when status
// says so. Nothing is ever added to a cart from here: the visitor leaves for the
// handoff address, with record ids only.
import { create } from 'zustand'
import { GENRES, STATUS, arrived } from '../first'
import { shopApi } from '../lib/shopApi'
import { announce } from '../lib/announce'
import { readList, writeList } from '../lib/device'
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
const EVERY = 40_000 // with the 10 s that the site remembers, a page left open follows the shop's switch within a minute
const LEFT = 5 * 60_000 // ms out of sight, after which the lists on screen are old
const RETRY = [15_000, 30_000, 60_000]
const PER_CHECK = 20
const STILL = 2500 // "Still checking"
const LEAVING = 15_000 // the order form did not come: the button is given back
const SETTLES = 1000 // ms a new price stands before Buy takes a tap: a second tap was for the old one
const PENDING = 60_000 // it may still come for so long after that

// ---- the two lists kept on this device. Read again before every write: another tab
// may have changed them.
const isId = (id) => Number.isSafeInteger(id) && id > 0
const isLine = (l) => isId(l?.id) && typeof l.sku === 'string'
  && typeof l.title === 'string' && Array.isArray(l.artists) && l.artists.every((a) => typeof a === 'string')
const isSent = (s) => isId(s?.id) && Date.now() - Date.parse(s.at) < SENT_FOR

const isPrice = (p) => Number.isInteger(p?.amount_minor) && /^[A-Z]{3}$/.test(p.currency)

const readBasket = () => {
  const lines = readList(BASKET_KEY, isLine)
    .filter((l, i, all) => all.findIndex((x) => x.id === l.id) === i).slice(0, MOST)
    .map((l) => (isPrice(l.price) ? l : { ...l, price: null }))
  seen(lines)
  return lines
}
/** A mark written while the clock was ahead reads as of now. */
const readSent = () => readList(SENT_KEY, isSent)
  .map((s) => (Date.parse(s.at) > Date.now() ? { ...s, at: new Date().toISOString() } : s))

/**
 * The order form did not come and the visitor reloaded this page: that left the page too,
 * and wrote a mark after the reload had begun. Nothing was sent.
 */
function reloaded() {
  if (performance.getEntriesByType?.('navigation')[0]?.type !== 'reload') return
  const sent = readSent()
  const real = sent.filter((s) => Date.parse(s.at) < Math.floor(performance.timeOrigin))
  if (real.length < sent.length) writeList(SENT_KEY, real)
}

const previewKey = () => {
  try { return localStorage.getItem(PREVIEW_KEY) } catch { return null }
}
/** What this device may do: a preview without its key is no purchase at all. */
const allowed = (shopMode) => (shopMode === 'preview' && !previewKey() ? 'off' : shopMode)

/** Counts as before keep the old object: the map draws again only when they change. */
const kept = (before, now) => (Object.keys(before).length === Object.keys(now).length
  && Object.keys(now).every((slug) => before[slug] === now[slug]) ? before : now)

export const differs = (a, b) => !!a && !!b && (a.amount_minor !== b.amount_minor || a.currency !== b.currency)

// ---- what is not drawn: timers, the ids on screen, the attempt under way
const watched = new Set() // lists of ids
let lastAsked = []
let attempt = 0
let stillTimer
let leavingTimer
let settlingTimer
let retryTimer
let retries = 0
let misses = 0 // status or counts that did not arrive, one after the other
let unheard = 0 // the same for the status alone
let turn = 0
let lastEnded = 0 // the turn of the last live check that ended, with or without an answer
let runs = 0
let gone = null // writes down what leaves, once the page is really left

/** The ids on screen: they are asked again when the shop has been silent. Returns the end. */
export function watch(ids) {
  const entry = [...ids]
  watched.add(entry)
  return () => watched.delete(entry)
}
/** Questions to the shop in the order they were asked: a later one is newer, whatever comes back first. */
export const nextTurn = () => { turn += 1; return turn }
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
  counted: null, // null: not asked yet; false: the counts did not arrive; true: `counts` is known
  unplaced: 0,
  offers: {}, // { sku: { state, reason, price, at } } as last heard, with the turn of the question
  basket: [], // records, 20 at most (world-basket)
  sent: [], // [{ id, at }] (world-sent)
  out: false, // lines were taken out: Undo stands
  taken: null, // { lines: [[position, line]], sent, top, full: Undo found no room }
  checking: false, // from the tap until the page is left
  leaving: false, // the shop has answered: its page is on its way
  settling: false, // a price has just changed under the finger
  slow: false,
  target: null, // the reference being checked, or 'basket'
  notice: null, // null | { kind: 'price'|'gone'|'failed'|'full'|'changed', sku, was }
  today: new Date().toDateString(), // "Sent at 22:05" is "on 25 December" the next morning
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
      const ids = due()
      if (ids.length) return get().check(ids)
      read()
      retryLater()
    }, RETRY[Math.min(retries, RETRY.length - 1)])
    retries += 1
  }

  /** What to ask after a silence: what is on screen, or what was asked last. */
  const due = () => {
    const ids = onScreen()
    return ids.length || !get().silent ? ids : lastAsked
  }

  function goSilent() {
    if (!get().silent) retries = 0
    judge({ silent: true, ready: true })
    retryLater()
  }

  function begin(target) {
    attempt += 1
    stay()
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
    if (gone) leavingTimer = setTimeout(stay, PENDING)
    set({ checking: false, slow: false, leaving: false, target: null })
  }

  /** Give up the attempt under way: the visitor went elsewhere. */
  function cancel() {
    attempt += 1
    end()
  }

  /** Nothing was sent: say why, and count it. */
  function refused(notice = null) {
    if (notice) set({ notice })
    if (notice?.kind === 'price' || notice?.kind === 'changed') get().settle()
    pulse('handoff_refused')
  }

  /** No usable answer to a tap is silence. */
  function unanswered(notice) {
    if (!get().silent) goSilent()
    refused(notice)
  }

  const stay = () => {
    if (gone) window.removeEventListener('pagehide', gone)
    gone = null
  }

  /** Opened from the home screen, where yoyaku.io comes in a sheet above this page. */
  const installed = () => !!navigator.standalone || !!window.matchMedia?.('(display-mode: standalone)').matches

  /**
   * Same tab. What was sent is written down when the page is left, not before: the
   * order form may never come. The button stays busy until then. A page opened from the
   * home screen is never left: there it is written down at once.
   */
  function leave(ids, handoff, target) {
    stay()
    gone = () => {
      stay()
      const at = new Date().toISOString()
      set({ sent: writeList(SENT_KEY, [
        ...readSent().filter((s) => !ids.includes(s.id)), ...ids.map((id) => ({ id, at })),
      ]) })
    }
    window.addEventListener('pagehide', gone)
    set({ checking: true, leaving: true, target })
    announce(t('Opening yoyaku.io'))
    pulse('handoff')
    window.location.assign(handoffUrl(handoff, ids, get().mode === 'preview' ? previewKey() : null))
    if (installed()) gone()
    leavingTimer = setTimeout(end, LEAVING)
  }

  let running = 0
  let readAt = 0
  let readTimer
  /** Status and counts. */
  async function read() {
    const mine = running
    if (!mine || document.hidden) return
    clearTimeout(readTimer)
    const now = readAt > 0 // the first question draws the screen: it does not wait for the shop
    readAt = Date.now()
    set({ today: new Date().toDateString() })
    const [status, genres] = await Promise.all([shopApi.status({ now }), shopApi.genres()])
    if (mine !== running) return
    const counts = genres.outcome === 'answer' && genres.data.counts
    // An answer that is not the one of the contract is no answer.
    const heard = status.outcome === 'answer' && !!status.data.catalogue
    misses = heard && counts ? 0 : misses + 1
    if (misses) readTimer = setTimeout(read, RETRY[Math.min(misses, RETRY.length) - 1])
    unheard = heard ? 0 : unheard + 1
    if (!heard) {
      set({ counted: get().counted ?? false, ...(!get().ready && { failed: true }) })
      // Prices and counts are of now: after some tries without a word they are silence.
      if (unheard > RETRY.length && get().ready && get().mode !== 'off' && !get().silent) goSilent()
      return
    }
    hear(status.data, counts ? genres.data : null)
  }

  /** What status says, and the counts when they came too (`genres`). */
  function hear({ mode, catalogue }, genres) {
    const before = get().updatedAt
    judge({
      ready: true,
      failed: false,
      shopMode: mode,
      stale: !!(catalogue.stale && catalogue.updated_at),
      updatedAt: catalogue.updated_at,
      total: catalogue.on_sale ?? null,
      // Nothing was ever asked to the shop itself: this answer is what ends the silence.
      ...(!due().length && { silent: false }),
      ...(genres
        ? { counts: kept(get().counts, genres.counts), unplaced: genres.unplaced, counted: true }
        : { counted: get().counted ?? false }),
    })
    if (!catalogue.updated_at || catalogue.updated_at === before) return
    // The shop has been read again: a list, a sheet or a basket left on screen holds what
    // was sold since. On arrival a sheet asks by itself; the basket is asked about too,
    // for the number beside its name counts what one tap would send.
    if (before) set({ epoch: get().epoch + 1 })
    if (!get().checking) get().check([...(before ? onScreen() : []), ...get().basket.map((l) => l.id)])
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

    /**
     * What the shop said before the app arrived (first.js), for the first drawing: without it
     * the screen shows a price or a basket that purchase off then takes away, and it moves.
     */
    hearFirst: () => {
      const [status, genres] = [arrived(STATUS), arrived(GENRES)]
      if (status?.catalogue && genres?.counts) hear(status, genres)
    },

    /** Read status and counts now, then each minute while the page is visible. Returns stop. */
    start: () => {
      runs += 1
      running = runs
      readAt = 0
      const stored = () => set({ basket: readBasket(), sent: readSent() })
      const again = () => {
        read()
        const ids = due()
        if (ids.length) get().check(ids)
      }

      reloaded()
      // The marks of 30 days or more leave the device too, as the privacy page says.
      if (readSent().length < readList(SENT_KEY).length) writeList(SENT_KEY, readSent())
      stored()
      read()
      const timer = setInterval(read, EVERY)

      const listeners = [
        [document, 'visibilitychange', () => {
          if (document.hidden || Date.now() - readAt <= EVERY) return
          // A page left for a while: its lists are asked again too, as after a silence.
          if (Date.now() - readAt > LEFT) set({ epoch: get().epoch + 1 })
          again()
        }],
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
        running = 0
        clearInterval(timer)
        clearTimeout(readTimer)
        clearTimeout(retryTimer)
        unfollow()
        for (const [on, name, run] of listeners) on.removeEventListener(name, run)
      }
    },

    /** Another price has just come on screen: a tap that was on its way meant the old one. */
    settle: () => {
      set({ settling: true })
      clearTimeout(settlingTimer)
      settlingTimer = setTimeout(() => set({ settling: false }), SETTLES)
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
      const at = performance.now() // the clock of the device may be put right meanwhile
      const asked = nextTurn()
      const answers = await Promise.all(parts.map((part) => shopApi.live(part)))
      // Only the last question says whether the shop answers, whatever comes back first.
      const newest = asked > lastEnded
      lastEnded = Math.max(lastEnded, asked)
      // An answer without its list says nothing either.
      if (answers.some((a) => a.outcome !== 'answer' || !Array.isArray(a.data.items))) {
        if (newest) goSilent()
        return { ok: false }
      }
      const items = new Map()
      const offers = { ...get().offers }
      for (const { data } of answers) {
        for (const item of data.items) {
          items.set(item.id, item)
          const sku = item.sku ?? skuOf(item.id)
          if (sku && !(offers[sku]?.turn > asked)) offers[sku] = { state: item.state, reason: item.reason, price: item.price, at, turn: asked }
        }
      }
      if (newest) clearTimeout(retryTimer)
      const last = answers[answers.length - 1].data
      // The shop may give a record another reference; its id stays. The line follows.
      const renamed = (l) => !!items.get(l.id)?.sku && items.get(l.id).sku !== l.sku
      judge({
        offers, ready: true, failed: false, shopMode: last.mode,
        ...(newest && { silent: false }),
        ...(get().basket.some(renamed) && {
          basket: writeList(BASKET_KEY, readBasket().map((l) => (renamed(l) ? { ...l, sku: items.get(l.id).sku } : l))),
        }),
      })
      return { ok: true, items, handoff: last.handoff }
    },

    /** One tap: ask the shop, then leave with this record if nothing has changed. */
    buy: async (record) => {
      if (get().checking || get().settling) return
      const shown = viewOf(record, get())
      if (shown.kind !== 'buy') return
      seen([record])
      const mine = begin(record.sku)
      const result = await get().check([record.id])
      if (mine !== attempt) return // the visitor went elsewhere
      end()
      const { sku } = record
      if (!result) return refused()
      if (!result.ok) return unanswered({ kind: 'failed', sku, was: null })
      const now = viewOf(record, get())
      if (now.kind === 'off' || now.kind === 'silent') return refused()
      if (now.kind !== 'buy') return refused({ kind: 'gone', sku, was: null })
      if (differs(shown.price, now.price)) {
        announce(t('The price has changed'))
        return refused({ kind: 'price', sku, was: shown.price })
      }
      if (!result.handoff) return unanswered({ kind: 'failed', sku, was: null })
      const basket = readBasket()
      if (basket.some((l) => l.id === record.id)) { // its line follows the price that was accepted
        set({ basket: writeList(BASKET_KEY, basket.map((l) => (l.id === record.id ? { ...l, price: now.price } : l))) })
      }
      leave([record.id], result.handoff, sku)
    },

    /**
     * The whole basket in one tap. `shown` is what the page counts in its total, a Map of
     * id to price: those records go, at those prices, and nothing else.
     */
    buyAll: async (shown) => {
      if (get().checking || get().settling) return
      const basket = readBasket()
      set({ basket })
      const { mode, health } = get()
      if (!basket.length || mode === 'off' || health !== 'ok') return
      const mine = begin('basket')
      const result = await get().check(basket.map((l) => l.id))
      if (mine !== attempt) return
      end()
      if (!result) return refused()
      if (!result.ok || !result.handoff) return unanswered()
      if (get().mode === 'off' || get().health !== 'ok') return refused()
      const lines = readBasket()
      const { offers } = get() // this answer, or a newer one
      const ok = lines.filter((l) => result.items.has(l.id) && offers[l.sku]?.state === 'buy' && offers[l.sku].price)
      const asShown = ok.every((l) => shown.has(l.id) && !differs(shown.get(l.id), offers[l.sku].price))
        && [...shown.keys()].every((id) => ok.some((l) => l.id === id))
      if (!asShown || !ok.length) {
        set({ basket: lines })
        announce(t('Your basket has changed'))
        return refused({ kind: 'changed', sku: null, was: null })
      }
      set({
        basket: writeList(BASKET_KEY, lines.map((l) =>
          (ok.includes(l) ? { ...l, price: offers[l.sku].price } : l))),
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
      // Another tab may have filled the basket since: what has no room waits, with its Undo.
      const lines = []
      for (const [at, line] of taken.lines) {
        if (basket.some((l) => l.id === line.id)) continue
        if (basket.length < MOST) basket.splice(Math.min(at, basket.length), 0, line)
        else lines.push([at, line])
      }
      const waits = (s) => lines.some(([, line]) => line.id === s.id)
      const sent = readSent()
      set({
        basket: writeList(BASKET_KEY, basket),
        sent: writeList(SENT_KEY, [...sent, ...taken.sent.filter((s) => !waits(s) && !sent.some((x) => x.id === s.id))]),
        out: lines.length > 0,
        taken: lines.length ? { ...taken, lines, sent: taken.sent.filter(waits), full: true } : null,
      })
      if (lines.length) announce(t('Your basket is full.'))
      else announce(basket.length === 1 ? t('In your basket, 1 record') : t('In your basket, {n} records', { n: basket.length }))
    },

    /** Status and counts, now. */
    refresh: () => read(),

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
