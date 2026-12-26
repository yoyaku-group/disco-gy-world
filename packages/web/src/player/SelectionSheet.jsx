// The sheet of a track of our selection: title, artist, year,
// why. The same order as a record, without the shop's parts.
// Props: track, stop, dock (element). States: with or without `why` and video.
import { useRef } from 'react'
import useDockRoom from '../shop/useDockRoom'
import WalkNote from '../panels/WalkNote'
import PlaceText from '../panels/PlaceText'
import ShareButton from '../panels/ShareButton'
import RecordStrip from '../shop/RecordStrip'
import SiteLinks from '../shell/SiteLinks'
import useStore from '../stores/useStore'
import { genreOf } from './tracks'

export default function SelectionSheet({ track, stop, dock }) {
  const sheet = useRef(null)
  const tall = useDockRoom(sheet)
  useStore((s) => s.details)
  const genre = genreOf(track)
  const name = useStore((s) => s.map?.genres.find((g) => g.slug === genre)?.name)
  return (
    <article className={`sheet selection-sheet${tall ? ' tall' : ''}`} data-part="SelectionSheet" ref={sheet}>
      <h2>{track.title}</h2>
      <p className="selection-artist">{track.artist}</p>
      <p className="selection-meta soft">{[track.year, name].filter(Boolean).join(' · ')}</p>
      {track.why && <p className="selection-why">{track.why}</p>}
      {dock}
      <WalkNote stop={stop} />
      {genre && <RecordStrip genre={genre} />}
      {genre && <PlaceText stop={stop} genre={genre} />}
      <ShareButton target={{ kind: stop.kind, id: stop.id, title: stop.title }} />
      <SiteLinks />
    </article>
  )
}
