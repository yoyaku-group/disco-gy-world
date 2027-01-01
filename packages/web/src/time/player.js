// What plays on the page of the years: one excerpt of a record, then the next record that
// has one. After the last record of the list, `ended` asks the page for the year after.
import { create } from 'zustand'
import useYouTube, { videoPlayer } from '../player/youtube'

// In a row: YouTube refuses this visitor ("confirm you're not a bot" has the same error as a
// video that is gone). Stop, say so, and leave the excerpts as they were.
const FAILURES = 6

// What YouTube answers for a video that its owner keeps on YouTube, and for a visitor it takes
// for a robot: it can still be watched there.
const ONLY_THERE = [101, 150, 153]
export const onYouTube = (video) => `https://www.youtube.com/watch?v=${video}`

const usePlayer = create((set, get) => ({
  list: [], // records, in the order of the page
  record: null,
  track: null,
  status: 'idle', // idle, loading, playing, paused, blocked (the browser wants a tap on the video)
  gone: {}, // videos that do not play here: 'there' (on YouTube only) or 'nowhere'
  failures: [], // the videos lost since the last one that played
  refused: false,
  ended: 0, // counts the ends of a list
  waiting: false, // at the end of a list that may still grow

  play: (record, track, list = get().list) => {
    set({ list, record, track, status: 'loading', waiting: false, refused: false })
    if (useYouTube.getState().answer?.choice !== 'yes') useYouTube.getState().ask('video')
  },

  step: (by) => {
    const { list, record, gone, play } = get()
    const first = (r) => r.tracks.find(({ video }) => !gone[video])
    const at = list.findIndex((r) => r.id === record?.id)
    for (let i = at + by; i >= 0 && i < list.length; i += by) {
      if (first(list[i])) return play(list[i], first(list[i]))
    }
    if (by > 0) set({ status: 'paused', waiting: true, ended: get().ended + 1 })
  },

  /** More records arrived under the one that plays. */
  extend: (items) => {
    const { list, record, waiting, step } = get()
    if (!record || items.length <= list.length || !items.some((r) => r.id === record.id)) return
    set({ list: items })
    if (waiting) step(1)
  },

  say: (status) => set(status === 'playing' ? { status, failures: [], refused: false } : { status }),

  /** Another excerpt of the same record first, then the next record. */
  lost: (code) => {
    const { record, track, gone, failures, play, step } = get()
    if (!track) return
    const lost = [...failures, track.video]
    if (lost.length >= FAILURES) {
      const kept = Object.fromEntries(Object.entries(gone).filter(([video]) => !lost.includes(video)))
      return set({ gone: kept, failures: [], status: 'paused', refused: true })
    }
    const now = { ...gone, [track.video]: ONLY_THERE.includes(code) ? 'there' : 'nowhere' }
    set({ gone: now, failures: lost, status: 'paused' })
    const other = record.tracks.find(({ video }) => !now[video])
    if (other) play(record, other)
    else step(1)
  },

  close: () => set({ record: null, track: null, status: 'idle', failures: [], refused: false, waiting: false }),
}))

/** Play or pause, from a button or the space bar: the player of YouTube answers with its state. */
export function toggle() {
  const player = videoPlayer()
  if (usePlayer.getState().status === 'playing') player?.pauseVideo?.()
  else player?.playVideo?.()
}

export default usePlayer
