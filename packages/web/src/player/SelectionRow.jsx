// One track of our selection in a list.
// Props: track, stop (the place it belongs to). States: with or without video.
import useStore from '../stores/useStore'
import { city, place } from '../lib/mapData'
import Picture from '../time/Picture'
import { pictureOf } from '../time/records'
import { langOf, t, useLanguage } from '../lib/words'
import useFamilyColour from './useFamilyColour'
import { sameTrack } from './tracks'

/** The tracks of our selection for a place. */
function tracksOf(stop) {
  const { details } = useStore.getState()
  if (stop?.tracks) return stop.tracks
  if (stop?.kind === 'genre') return details?.genres[stop.id]?.records ?? []
  if (stop?.kind === 'city') return (city(stop.id)?.genres ?? []).flatMap((slug) => details?.genres[slug]?.records ?? [])
  return []
}

/** Its sleeve among the others of its place. A list never starts a sound. */
function open(track, stop) {
  let tracks = tracksOf(stop)
  let at = tracks.findIndex((other) => sameTrack(other, track))
  if (at < 0) [tracks, at] = [[track], 0]
  const title = stop?.title ?? (stop?.kind === 'city' ? city(stop.id)?.name : place(stop?.id)?.name) ?? track.artist
  const { open: openStop, step } = useStore.getState()
  openStop({ kind: 'selection', id: stop?.id ?? 'selection', title, tracks, sel: true }, { push: true })
  if (at > 0) step(at)
}

export default function SelectionRow({ track, stop }) {
  useLanguage()
  const colour = useFamilyColour(track)
  return (
    <button
      type="button"
      className="selection-row"
      data-part="SelectionRow"
      style={{ '--family': colour }}
      onClick={() => open(track, stop)}
    >
      <span className="sel-disc" aria-hidden="true">
        {track.video && <Picture record={{ id: 0, picture: pictureOf([track.video]) }} />}
      </span>
      <span>
        <b>{track.title}</b>
        <span>{track.artist}</span>
        <small className="soft">
          {track.year}
          {!track.video && <span lang={langOf('No video for this record.')}> {t('No video for this record.')}</span>}
        </small>
      </span>
    </button>
  )
}
