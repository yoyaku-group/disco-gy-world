import { expect, test } from 'vitest'
import { extrasOf, flatLinks, listeningCut } from '../vision/playback'

const intro = { id: 'abcdefghijk', title: 'Intro 1' }
const single = { id: 'abcdefghij2', title: 'Single' }
const tracks = [
  { edition_track_id: '0', position: 'A1', suggested_video_id: intro.id },
  { edition_track_id: '1', position: 'A2', video_id: single.id },
  { edition_track_id: '2', position: 'B1', title: single.title },
]

test('a disc tap skips suggestions and never changes the selected face or cut', () => {
  const item = { tracks, ...flatLinks(tracks, { videos: [single, intro] }) }
  expect(item.suggestedTrackVideos['0']).toBe(intro)
  expect(listeningCut(item)).toEqual({ cut: tracks[1], clip: single })
  expect(listeningCut(item, { side: 'A', track: '1' })?.clip).toBe(single)
  expect(listeningCut(item, { side: 'B' })).toBeNull()
  expect(listeningCut(item, { side: 'A', track: '0' })).toBeNull()
  expect(listeningCut({ tracks })).toBeNull()
})

test('a flat viewer refuses missing, repeated and conflicting clip references', () => {
  const raw = { videos: [single, intro] }
  expect(flatLinks(tracks, { videos: [intro] }).trackVideos).toEqual({})
  expect(flatLinks(tracks, { videos: [single, single] }).trackVideos).toEqual({})
  expect(flatLinks([...tracks, { position: 'B2', suggested_video_id: single.id }], raw).trackVideos).toEqual({})
  expect(flatLinks([...tracks, { position: 'A2' }], raw).trackVideos).toEqual({})
  expect(flatLinks([{ ...tracks[0], video_id: single.id }], raw).trackVideos).toEqual({})
})

test('listed tracks and suggestions never appear a second time in extras', () => {
  const extra = { id: '00000000000', title: 'Unconfirmed session' }
  const videos = [intro, extra, single]
  expect(extrasOf({ videos, ...flatLinks(tracks, { videos }) })).toEqual([extra])
  expect(extrasOf({ videos })).toEqual(videos)
})
