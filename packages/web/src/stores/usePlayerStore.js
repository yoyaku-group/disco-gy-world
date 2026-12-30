// One sound at a time: the excerpt of a record, or a video.
//
// Sound starts only here, and only from a call that a tap asked for: play(), toggle(),
// next() and previous(), playVideo(). After that it goes on by the rules of the queue:
// the next track of the record, then, with "Walk on by itself", the next record.
import { create } from 'zustand'
import * as engine from '../player/audio'
import * as lock from '../player/mediaSession'
import useYouTube, { videoPlayer } from '../player/youtube'
import { frontTrack, sameTrack } from '../player/tracks'
import { clearNote, note, useNote } from '../lib/announce'
import { readList, writeList } from '../lib/device'
import { nextPlaces } from '../lib/mapData'
import { pulse } from '../lib/pulse'
import { shopApi } from '../lib/shopApi'
import { t } from '../lib/words'
import { recordOf } from '../shop/seen'
import useShopStore from './useShopStore'
import useStore from './useStore'

const KEPT_KEY = 'world-kept'
const FAILURES = 3 // in a row, then the player stops trying
export const FIRST_NOTE = 6000
export const SHORT_NOTE = 2000

export const FAILED = 'That excerpt did not play. Next one.'
const FAILED_ALONE = 'That excerpt did not play.'
const GONE = 'That record is no longer in the shop.'
const OFFLINE = 'You are offline. The map and your basket stay here.'

const readKept = () => readList(KEPT_KEY, (k) => typeof k?.sku === 'string' && typeof k.title === 'string' && Array.isArray(k.artists))

const records = new Map() // every record the player has met, by sku
const asked = new Map() // questions about excerpts under way, by sku
let turn = 0 // whatever is still on its way for an older turn is dropped
let waiting = null // { sku, turn } the record that is asked for, to play next
let failures = 0
let heard = null // the excerpt already counted
let following = false
let silent = null // the record without an excerpt on which the sound of the visitor stopped

/** A note that leaves by itself; it stays while a pointer or the focus is on it. */
function brief(text, time, action) {
  note(text, action)
  const mine = useNote.getState().note
  const leave = () => {
    if (useNote.getState().note !== mine) return
    if (document.querySelector('[data-part="Note"]:hover, [data-part="Note"]:focus-within')) setTimeout(leave, 1000)
    else clearNote()
  }
  setTimeout(leave, time)
}

/** { record, gone }: a record with its title and cover, from the shop when only its reference is known. */
async function resolve(sku) {
  if (!records.has(sku) && recordOf(sku)) records.set(sku, recordOf(sku))
  if (records.has(sku)) return { record: records.get(sku) }
  const answer = await shopApi.record(sku)
  if (answer.outcome !== 'answer' || !answer.data.record) return { record: null, gone: answer.status === 404 }
  records.set(sku, answer.data.record)
  return { record: answer.data.record }
}

const placeNow = () => {
  const { stop } = useStore.getState()
  return stop && { kind: stop.kind, id: stop.id, title: stop.title, skus: stop.skus }
}

/** The records around `record`: the list given, else the row of the open place. */
function listOf(record, list, now) {
  const holds = (entries) => entries?.some((r) => r.sku === record.sku)
  if (holds(list)) return list
  const { stop } = useStore.getState()
  if (stop?.skus.includes(record.sku)) return stop.skus.map((sku) => records.get(sku) ?? recordOf(sku) ?? { sku })
  return holds(now) ? now : [record]
}

/** Buy must not change under a thumb: with a purchase under way, or its answer on the screen, the row stays. */
function buying() {
  const { checking, notice } = useShopStore.getState()
  return !!(checking || notice)
}

/** Is `sku`, by default the record that plays, the one the visitor is looking at? */
function watching(sku = usePlayerStore.getState().current?.sku) {
  const { stop, page, index } = useStore.getState()
  return !page && !!stop && !!sku && stop.skus[index] === sku
}

const usePlayerStore = create((set, get) => {
  /** { status: 'ok'|'none'|'failed', list } of the excerpts. A failure is never remembered. */
  const loadTracks = (sku) => {
    const known = get().tracks[sku]
    if (known?.status === 'ok' || known?.status === 'none') return Promise.resolve(known)
    if (asked.has(sku)) return asked.get(sku)
    const keep = (entry) => {
      asked.delete(sku)
      set({ tracks: { ...get().tracks, [sku]: entry } })
      return entry
    }
    const question = records.get(sku)?.has_audio === false
      ? Promise.resolve(keep({ status: 'none', list: [] }))
      : shopApi.tracks(sku).then((answer) => {
        if (answer.outcome === 'refused' && answer.status === 404) return keep({ status: 'none', list: [] })
        if (answer.outcome !== 'answer') return keep({ status: 'failed', list: [] })
        const list = (answer.data.tracks ?? []).filter((track) => track?.url)
        return keep({ status: list.length ? 'ok' : 'none', list })
      })
    if (records.get(sku)?.has_audio !== false) asked.set(sku, question)
    return question
  }

  /** The record `d` steps away from `from` in the queue that may have an excerpt. */
  const neighbour = (d, from = get().current?.sku) => {
    const { list } = get()
    let i = list.findIndex((r) => r.sku === from)
    if (i < 0) return null
    for (i += d; i >= 0 && i < list.length; i += d) {
      const sku = list[i].sku
      if ((records.get(sku) ?? list[i]).has_audio !== false && get().tracks[sku]?.status !== 'none') return sku
    }
    return null
  }

  /** Stop whatever sounds or is about to. */
  const silence = () => {
    turn += 1
    silent = null
    engine.stop()
  }

  const finish = () => {
    const { current } = get()
    silence()
    set({ status: 'paused', time: 0, current: { sku: current.sku, k: 0 } })
    lock.told('paused')
  }

  /**
   * What plays goes on until the record asked for is there. One that cannot be had is
   * passed over. `d`: see play().
   */
  const playEntry = async (sku, d = 0, k = 0, list = get().list) => {
    const known = records.get(sku) ?? recordOf(sku)
    if (known) return get().play(known, k, list, d)
    if (waiting?.sku === sku && waiting.turn === turn) return
    engine.unlock()
    const mine = { sku, turn }
    waiting = mine
    const { record, gone } = await resolve(sku)
    // Another tap has decided since.
    if (waiting !== mine || turn !== mine.turn) return
    waiting = null
    if (record) return get().play(record, k, list, d)

    if (gone) set({ tracks: { ...get().tracks, [sku]: { status: 'none', list: [] } } })
    else failures += 1
    const place = (x) => list.findIndex((r) => r.sku === x)
    const way = place(sku) < place(get().current?.sku) ? -1 : 1
    const next = failures < FAILURES && navigator.onLine !== false && list.length && !buying() ? neighbour(way, sku) : null
    if (next) {
      brief(t(gone ? GONE : FAILED), 4000)
      return onTo(next, sku, way)
    }
    if (navigator.onLine === false) note(t(OFFLINE))
    else brief(t(gone ? GONE : FAILED_ALONE), 4000)
    if (get().status === 'loading' && get().current) finish() // nothing sounds any more
  }

  /** On to `sku` in the queue, going the way `d`; the row follows when it shows `from`. */
  const onTo = (sku, from, d) => {
    const watched = watching(from)
    const started = playEntry(sku, d)
    if (watched) {
      const { stop, index, step } = useStore.getState()
      const at = stop.skus.indexOf(sku)
      if (at >= 0) step(at - index)
    }
    return started
  }

  const prefetch = () => {
    for (const sku of [neighbour(1), neighbour(-1)]) {
      if (sku) resolve(sku).then(({ record }) => { if (record) loadTracks(sku) })
    }
  }

  const fail = () => {
    failures += 1
    const { record, current, tracks } = get()
    set({ status: 'failed' })
    lock.told('paused')
    if (navigator.onLine === false) return note(t(OFFLINE))
    if (failures >= FAILURES) return
    const nextTrack = (tracks[current.sku]?.list.length ?? 0) > current.k + 1
    const nextRecord = neighbour(1)
    if (!nextTrack && (!nextRecord || buying())) return
    brief(t(FAILED), 4000)
    if (nextTrack) get().play(record, current.k + 1)
    else playEntry(nextRecord, 1)
  }

  const listener = (mine) => ({
    state: (status) => {
      if (mine !== turn || get().status === status) return
      set({ status })
      if (status === 'paused' || status === 'blocked') lock.told('paused')
      if (status !== 'playing') return
      lock.told('playing')
      failures = 0
      const { current, record } = get()
      if (heard === current.sku) return
      heard = current.sku
      useStore.getState().addHeard(record)
      pulse('listen')
    },
    time: (time, length) => {
      if (mine !== turn) return
      set({ time, ...(Number.isFinite(length) && length > 0 && { length }) })
    },
    ended: () => { if (mine === turn) ended() },
    failed: () => { if (mine === turn) fail() },
  })

  /** After the last record of a place: the place that Next names. */
  const walkOn = () => {
    const { stop, open } = useStore.getState()
    const [next] = nextPlaces({ ...stop, genres: get().record?.genres }, useShopStore.getState().counts)
    if (next) open({ kind: next.kind, id: next.id }, { sound: true, walk: next.walk ?? null })
  }

  const ended = () => {
    const { current, record, tracks, auto } = get()
    // After a track comes the next one of the same record.
    if ((tracks[current.sku]?.list.length ?? 0) > current.k + 1) return get().play(record, current.k + 1)
    const radio = get().list === get().radioList
    if ((!auto && !radio) || buying()) return finish()
    if (radio && current.sku === get().list.at(-1)?.sku) return finish()
    const next = neighbour(1)
    if (radio) return next ? playEntry(next, 1) : finish()
    // The visitor follows the row: it walks on with the sound.
    const { stop, index } = useStore.getState()
    const follows = watching()
    if (next && (!follows || stop.skus.indexOf(next) > index)) {
      set({ status: 'loading' })
      return onTo(next, current.sku, 1)
    }
    if (!follows) return finish()
    finish()
    walkOn()
  }

  const leaveVideo = () => {
    if (!get().video) return
    videoPlayer()?.pauseVideo?.()
    set({ video: null, status: 'off', place: null })
  }

  const showVideo = (track) => {
    silence()
    lock.told('none')
    set({ video: track, current: null, record: null, status: 'loading', time: 0, length: 0, place: placeNow() })
  }

  /** The row of the place that plays has more records: the queue has them too. */
  const grown = (stop, before) => {
    const { place, current } = get()
    if (get().list === get().radioList || !stop || !place || !current || stop.skus === before?.skus) return
    if (stop.kind !== place.kind || stop.id !== place.id || !stop.skus.includes(current.sku)) return
    set({ list: stop.skus.map((sku) => records.get(sku) ?? recordOf(sku) ?? { sku }), place: { ...place, skus: stop.skus } })
  }

  /** Follow the navigation: started by the first sound of the visit. */
  const follow = () => {
    if (following) return
    following = true
    lock.controls({
      play: () => { if (get().current && get().status !== 'playing') get().toggle() },
      pause: () => { if (['playing', 'loading'].includes(get().status)) get().toggle() },
      stop: () => get().quit(),
      nexttrack: () => get().next(),
      previoustrack: () => get().previous(),
    })
    useStore.subscribe((state, before) => {
      if (state.stop === before.stop && state.index === before.index && state.page === before.page) return
      grown(state.stop, before.stop)
      const { video, current, status } = get()
      // A video never moves to the strip: leaving it pauses it.
      if (video?.section && state.page?.name !== video.section) leaveVideo()
      if (video && sameTrack(frontTrack(before), video) && !sameTrack(frontTrack(state), video)) leaveVideo()
      const [now, then] = [state.stop, before.stop]
      const gone = !now || !then || state.page || before.page || now.kind !== then.kind || now.id !== then.id
      if (gone) silent = null
      // Next, Previous or a swipe while the record in front plays: the next one plays.
      // So does the one after a record that had nothing to play.
      const sounds = current ? (status === 'playing' || status === 'loading') && current.sku : silent
      if (!sounds || gone || state.index === before.index || now.skus.join() !== then.skus.join()) return
      const sku = now.skus[state.index]
      if (then.skus[before.index] === sounds && sku && sku !== sounds) playEntry(sku)
    })
  }

  return {
    current: null, // { sku, k } the excerpt k of a record
    dock: null, // the record whose Play button is on the screen: the strip does not repeat it
    record: null, // that record, for the strip
    video: null, // the selection track whose video is on screen
    list: [], // the records of the place that plays: next() goes on from the strip
    asking: null, // null, or { track } while the YouTube question stands (track null: "YouTube choice")
    status: 'off', // 'off' | 'loading' | 'playing' | 'paused' | 'blocked' | 'failed'
    time: 0,
    length: 0,
    place: null, // { kind, id, title, skus } of the place that plays
    kept: readKept(), // [{ id, sku, title, artists, image }] world-kept
    youtube: useYouTube.getState().answer?.choice ?? '', // '' | 'yes' | 'no'
    auto: false, // "Walk on by itself when a record ends"
    tracks: {}, // { sku: { status: 'ok'|'none'|'failed', list: [{ title, url, duration }] } }
    gone: {}, // { video id: true } videos that YouTube refused to play here

    /** The record and its excerpts, asked ahead of the tap that will want them. */
    prepare: (sku) => resolve(sku).then(({ record }) => (record ? loadTracks(sku) : null)),

    /**
     * Play excerpt `k` of `record`; `list` is the queue it belongs to. `d` is the way to go
     * on, 1 or -1, when the record has nothing to play: a place that opens is there to be
     * heard. 0: the visitor asked for this very record, and reads that it has none.
     */
    play: (record, k = 0, list = undefined, d = list ? 1 : 0) => {
      follow()
      const state = get()
      records.set(record.sku, record)
      list?.forEach((r) => { if (r.title !== undefined) records.set(r.sku, r) })
      const continuing = state.list === state.radioList && state.current?.sku === record.sku
      const queue = listOf(record, list ?? (continuing ? state.radioList : undefined), state.list)
      // The same excerpt asked twice (the sleeve and the button) stays one.
      if (state.current?.sku === record.sku && state.current.k === k
        && (state.status === 'loading' || state.status === 'playing')) return set({ list: queue })

      const known = state.tracks[record.sku]
      turn += 1
      silent = null
      const mine = turn
      // With the address in hand the element goes straight to it, which a locked phone
      // allows; else nothing of the record before may come back while we ask.
      if (known?.status !== 'ok') engine.stop()
      set({
        current: { sku: record.sku, k }, record, list: queue, video: null, status: 'loading',
        time: 0, length: known?.list[k]?.duration ?? 0,
        place: queue === state.list && state.place ? state.place : placeNow(),
      })
      lock.describe(record)
      const go = (entry) => {
        if (mine !== turn) return
        if (entry.status === 'none') {
          const next = d && !buying() && neighbour(d)
          if (next) return onTo(next, record.sku, d)
          lock.told('none')
          silent = record.sku
          return set({ status: 'off', current: null, record: null })
        }
        if (entry.status === 'failed') return fail()
        const at = entry.list[k] ? k : 0
        set({ current: { sku: record.sku, k: at }, length: entry.list[at].duration ?? 0 })
        engine.start(entry.list[at].url, listener(mine))
        prefetch()
      }
      if (known?.status === 'ok' || known?.status === 'none') return go(known)
      engine.unlock() // the address has to be fetched first
      loadTracks(record.sku).then(go)
    },

    /** play() for a reference alone, as in the list of tracks. */
    playSku: (sku, k = 0) => playEntry(sku, 0, k, []),

    playVideo: (track) => {
      follow()
      if (!track?.video) return
      const { youtube } = get()
      if (youtube === 'yes') showVideo(track)
      else if (!youtube) get().ask(track) // after a no, the sleeve says that YouTube is off
    },

    /** Play or pause what plays now. */
    toggle: () => {
      const { video, status, current, record } = get()
      // The visitor decides: a place that still waits for its records will not start over this.
      if (video || current) useStore.getState().soundDone()
      if (video) {
        const player = videoPlayer()
        if (status === 'playing' || status === 'loading') player?.pauseVideo?.()
        else player?.playVideo?.()
        return
      }
      if (!current) return
      if (status === 'playing' || status === 'loading') {
        turn += 1 // drops an address still on its way
        engine.pause()
        set({ status: 'paused' })
        lock.told('paused')
        return
      }
      failures = 0
      // The listener of the excerpt that waits belongs to an earlier turn: give it this one.
      if (status !== 'failed' && engine.resume(listener(turn))) set({ status: 'loading' })
      else get().play(record, current.k) // after its end, or before its address had come
    },

    skipRadio: (sku) => {
      const { list, radioList, current } = get()
      if (list !== radioList || !current || !list.some(r => r.sku === sku)) return
      const index = list.findIndex(r => r.sku === sku)
      const keep = list.filter(r => r.sku !== sku)
      set({ list: keep, radioList: keep })
      if (current.sku !== sku) return
      if (keep[index]) get().play(keep[index], 0, keep, 1)
      else get().quit()
    },
    next: () => move(1),
    previous: () => {
      const { current } = get()
      if (current?.k > 0) return get().play(get().record, current.k - 1)
      move(-1)
    },
    /** Is there a record after this one that may have an excerpt? */
    hasNext: () => !!neighbour(1),

    quit: () => {
      useStore.getState().soundDone()
      silence()
      videoPlayer()?.pauseVideo?.()
      lock.told('none')
      set({ current: null, record: null, radioList: null, video: null, status: 'off', time: 0, length: 0, place: null })
    },

    /** The heart: kept on this device, and nobody is told. */
    keep: ({ id, sku, title, artists, image }) => {
      const list = readKept()
      const had = list.some((k) => k.sku === sku)
      const next = had ? list.filter((k) => k.sku !== sku) : [{ id, sku, title, artists, image }, ...list]
      set({ kept: writeList(KEPT_KEY, next) })
      if (had) brief(t('Removed'), SHORT_NOTE)
      else if (list.length) brief(t('Kept'), SHORT_NOTE)
      else {
        brief(t('Kept on this device. Find it in the Menu.'), FIRST_NOTE, {
          label: t('See kept records'),
          run: () => useStore.getState().openPage({ name: 'kept' }),
        })
      }
    },

    choose: (answer) => useYouTube.getState().choose(answer),
    setAuto: (auto) => set({ auto }),
    ask: (track = null) => {
      videoPlayer()?.pauseVideo?.() // the question covers the video
      set({ asking: { track } })
      useYouTube.getState().ask(track ? 'video' : 'choice')
    },
    /** Inside a tap: lets the excerpt speak once its address arrives. */
    unlock: () => {
      follow()
      engine.unlock()
    },

    /** For the video: what its player reports. */
    videoState: (status) => {
      const { video, status: was } = get()
      if (!video || was === status) return
      set({ status })
      if (status === 'playing' && heard !== video.video) {
        heard = video.video
        pulse('listen')
      }
    },
    videoGone: (id) => set({ gone: { ...get().gone, [id]: true }, video: null, status: 'off', place: null }),
    videoFailed: () => { if (get().video) set({ video: null, status: 'off', place: null }) },
  }

  function move(d) {
    const sku = neighbour(d)
    if (!sku || get().video) return
    onTo(sku, get().current.sku, d) // the row follows what the visitor asked for
  }
})

// The answer is kept by player/youtube.js: this is only its reflection.
useYouTube.subscribe(({ answer, question, failed }, before) => {
  const player = usePlayerStore.getState()
  const youtube = answer?.choice ?? ''
  const asking = !question && player.asking?.track
  usePlayerStore.setState({ youtube, ...(!question && { asking: null }) })
  if (youtube !== 'yes') {
    if (player.video) usePlayerStore.setState({ video: null, status: 'off', place: null })
  } else if (asking) {
    // "Allow and play" was about this very track, if the visitor is still on it.
    const now = useStore.getState()
    if ((asking.section && asking.section === now.page?.name) || !now.stop || sameTrack(frontTrack(now), asking)) player.playVideo(asking)
  }
  if (failed !== before.failed) player.videoFailed()
})

// Kept or removed in another tab: two tabs never lose each other's records.
window.addEventListener('storage', (e) => {
  if (e.key === KEPT_KEY) usePlayerStore.setState({ kept: readKept() })
})

export default usePlayerStore
