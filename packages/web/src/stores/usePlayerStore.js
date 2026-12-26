// Owner: lot 3 (player). One sound at a time: the excerpt of a record, or a video.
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
import { nextPlaces } from '../lib/mapData'
import { pulse } from '../lib/pulse'
import { shopApi } from '../lib/shopApi'
import { t } from '../lib/words'
import useShopStore from './useShopStore'
import useStore from './useStore'

const KEPT_KEY = 'world-kept'
const FAILURES = 3 // in a row, then the player stops trying
export const FIRST_NOTE = 6000
export const SHORT_NOTE = 2000

export const FAILED = 'That excerpt did not play. Next one.'

function readKept() {
  try {
    const list = JSON.parse(localStorage.getItem(KEPT_KEY))
    return Array.isArray(list) ? list.filter((k) => typeof k?.sku === 'string') : []
  } catch {
    return [] // damaged or no storage counts as empty
  }
}

const records = new Map() // every record the player has met, by sku
const asked = new Map() // questions about excerpts under way, by sku
let turn = 0 // whatever is still on its way for an older turn is dropped
let failures = 0
let heard = null // the excerpt already counted
let following = false

/** A note that leaves by itself; it stays while a pointer or the focus is on it. */
function brief(text, time, action) {
  note(text, action)
  const leave = () => {
    if (useNote.getState().note?.text !== text) return
    if (document.querySelector('[data-part="Note"]:hover, [data-part="Note"]:focus-within')) setTimeout(leave, 1000)
    else clearNote()
  }
  setTimeout(leave, time)
}

/** A record with its title and cover, from the shop when only its reference is known. */
async function resolve(sku) {
  if (records.has(sku)) return records.get(sku)
  const answer = await shopApi.record(sku)
  if (answer.outcome !== 'answer') return null
  records.set(sku, answer.data.record)
  return answer.data.record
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
  if (stop?.skus.includes(record.sku)) return stop.skus.map((sku) => records.get(sku) ?? { sku })
  return holds(now) ? now : [record]
}

/** The record the visitor is looking at is the one that plays. */
function watching() {
  const { stop, page, index } = useStore.getState()
  return !page && !!stop && stop.skus[index] === usePlayerStore.getState().current?.sku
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

  /** The record `d` steps away in the queue that may have an excerpt. */
  const neighbour = (d) => {
    const { list, current } = get()
    let i = list.findIndex((r) => r.sku === current?.sku)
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
    engine.stop()
  }

  const playEntry = async (sku, k = 0, list = get().list) => {
    const known = records.get(sku)
    if (known) return get().play(known, k, list)
    engine.unlock()
    const mine = ++turn
    const record = await resolve(sku)
    if (mine !== turn) return
    if (record) get().play(record, k, list)
  }

  const prefetch = () => {
    for (const sku of [neighbour(1), neighbour(-1)]) {
      if (sku) resolve(sku).then((record) => { if (record) loadTracks(sku) })
    }
  }

  const fail = () => {
    failures += 1
    const { record, current, tracks } = get()
    set({ status: 'failed' })
    lock.told('paused')
    if (navigator.onLine === false) return note(t('You are offline. The map and your basket stay here.'))
    if (failures >= FAILURES) return
    const nextTrack = (tracks[current.sku]?.list.length ?? 0) > current.k + 1
    const nextRecord = neighbour(1)
    const { checking, notice } = useShopStore.getState()
    // Buy must not change under a thumb: another record waits for the purchase to settle.
    if (!nextTrack && (!nextRecord || checking || notice)) return
    brief(t(FAILED), 4000)
    if (nextTrack) get().play(record, current.k + 1)
    else playEntry(nextRecord)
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
    const { stop, walk, details } = useStore.getState()
    const { record } = get()
    const [next] = nextPlaces({ ...stop, genres: record?.genres }, useShopStore.getState().counts)
    if (!next) return
    const stops = walk && details?.walks?.find((w) => w.id === walk.id)?.stops
    const onWalk = stops?.[walk.i + 1]?.genre === next.id
    useStore.getState().open(
      { kind: next.kind, id: next.id },
      { sound: true, walk: onWalk ? { id: walk.id, i: walk.i + 1 } : null },
    )
  }

  const ended = () => {
    const { current, record, tracks, auto } = get()
    // After a track comes the next one of the same record.
    if ((tracks[current.sku]?.list.length ?? 0) > current.k + 1) return get().play(record, current.k + 1)
    const finish = () => {
      silence()
      set({ status: 'paused', time: 0, current: { sku: current.sku, k: 0 } })
      lock.told('paused')
    }
    const { checking, notice } = useShopStore.getState()
    // Buy must not change under a thumb: with a purchase under way the sound ends here.
    if (!auto || checking || notice) return finish()
    const next = neighbour(1)
    if (!watching()) return next ? playEntry(next) : finish()
    // The visitor follows the row: it walks on with the sound.
    const { stop, index, step } = useStore.getState()
    if (next && stop.skus.indexOf(next) > index) {
      step(stop.skus.indexOf(next) - index)
      return playEntry(next)
    }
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
      const { video, current, status } = get()
      // A video never moves to the strip: leaving it pauses it.
      if (video && sameTrack(frontTrack(before), video) && !sameTrack(frontTrack(state), video)) leaveVideo()
      // Next, Previous or a swipe while the record in front plays: the next one plays.
      if (!current || (status !== 'playing' && status !== 'loading')) return
      const [now, then] = [state.stop, before.stop]
      if (!now || !then || state.page || before.page || state.index === before.index) return
      if (now.kind !== then.kind || now.id !== then.id || now.skus.join() !== then.skus.join()) return
      const sku = now.skus[state.index]
      if (then.skus[before.index] === current.sku && sku && sku !== current.sku) playEntry(sku)
    })
  }

  return {
    current: null, // { sku, k } the excerpt k of a record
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
    gone: {}, // { video id: true } videos that YouTube no longer plays

    /** The record and its excerpts, asked ahead of the tap that will want them. */
    prepare: (sku) => resolve(sku).then((record) => (record ? loadTracks(sku) : null)),

    /** Play excerpt `k` of `record`; `list` is the queue it belongs to. */
    play: (record, k = 0, list = undefined) => {
      follow()
      const state = get()
      records.set(record.sku, record)
      list?.forEach((r) => { if (r.title !== undefined) records.set(r.sku, r) })
      const queue = listOf(record, list, state.list)
      // The same excerpt asked twice (the sleeve and the button) stays one.
      if (state.current?.sku === record.sku && state.current.k === k
        && (state.status === 'loading' || state.status === 'playing')) return set({ list: queue })

      const known = state.tracks[record.sku]
      turn += 1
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
          lock.told('none')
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
    playSku: (sku, k = 0) => playEntry(sku, k, []),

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
      if (status === 'failed') {
        failures = 0
        return get().play(record, current.k)
      }
      const mine = turn
      set({ status: 'loading' })
      // The listener of the excerpt that waits belongs to an earlier turn: give it this one.
      if (!engine.resume(listener(mine))) get().play(record, current.k)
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
      set({ current: null, record: null, video: null, status: 'off', time: 0, length: 0, place: null })
    },

    /** The heart: kept on this device, and nobody is told. */
    keep: ({ id, sku, title, artists, image }) => {
      const list = readKept()
      const had = list.some((k) => k.sku === sku)
      const next = had ? list.filter((k) => k.sku !== sku) : [{ id, sku, title, artists, image }, ...list]
      try { localStorage.setItem(KEPT_KEY, JSON.stringify(next)) } catch { /* for this visit only */ }
      set({ kept: next })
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
    if (watching()) {
      const { stop, index, step } = useStore.getState()
      const at = stop.skus.indexOf(sku)
      if (at >= 0) step(at - index) // the row follows what the visitor asked for
    }
    playEntry(sku)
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
    if (!now.stop || sameTrack(frontTrack(now), asking)) player.playVideo(asking)
  }
  if (failed !== before.failed) player.videoFailed()
})

// Kept or removed in another tab: two tabs never lose each other's records.
window.addEventListener('storage', (e) => {
  if (e.key === KEPT_KEY) usePlayerStore.setState({ kept: readKept() })
})

export default usePlayerStore
