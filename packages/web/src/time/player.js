// What plays on the page of the years: one excerpt of a record, then the next record that
// has one. After the last record of the list, `ended` asks the page for the year after.
import { create } from 'zustand'
import useYouTube, { videoPlayer } from '../player/youtube'

// In a row: YouTube refuses this visitor ("confirm you're not a bot" has the same error as a
// video that is gone). Stop, say so, and leave the excerpts as they were.
const FAILURES = 6

/** The first excerpt of a record that plays here. */
export const firstOf = (record, gone) => record?.tracks.find(({ video }) => !gone[video])

/** Is it this record that a tap stops or starts again? Loading, or held back by the browser, it needs the tap itself. */
export const answers = (status) => ['playing', 'paused', 'loading', 'blocked'].includes(status)

const usePlayer = create((set, get) => ({
  list: [], // records, in the order of the page
  record: null,
  track: null,
  turn: 0, // counts what was asked to play: two records may share one video
  status: 'idle', // idle, loading, playing, paused, blocked (the browser wants a tap on the video), off (videos switched off)
  gone: {}, // { video: true } videos that do not play here
  failures: [], // the videos lost since the last one that played
  refused: false,
  ended: 0, // counts the ends of a list
  waiting: false, // at the end of a list that may still grow

  play: (record, track, list = get().list) => {
    const status = useYouTube.getState().start() ? 'loading' : 'off'
    set({ list, record, track, status, waiting: false, refused: false, turn: get().turn + 1 })
  },

  step: (by) => {
    const { list, record, gone, play } = get()
    const at = list.findIndex((r) => r.id === record?.id)
    for (let i = at + by; i >= 0 && i < list.length; i += by) {
      const track = firstOf(list[i], gone)
      if (track) return play(list[i], track)
    }
    if (by < 0) return record && play(record, get().track) // before the first one: its excerpt again
    videoPlayer()?.pauseVideo?.()
    set({ status: 'paused', waiting: true, ended: get().ended + 1 })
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
  lost: () => {
    const { record, track, gone, failures, play, step } = get()
    if (!track) return
    const lost = [...failures, track.video]
    if (lost.length >= FAILURES) {
      const kept = Object.fromEntries(Object.entries(gone).filter(([video]) => !lost.includes(video)))
      return set({ gone: kept, failures: [], status: 'paused', refused: true })
    }
    const now = { ...gone, [track.video]: true }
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
