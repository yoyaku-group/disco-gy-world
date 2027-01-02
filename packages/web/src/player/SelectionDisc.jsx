// The picture of a track's video over a record drawn in the family's colour (--family), which stays
// when there is no video or no picture.
// Props: track.
import Picture from '../time/Picture'
import { pictureOf } from '../time/records'

export default function SelectionDisc({ track }) {
  return (
    <span className="sel-disc" aria-hidden="true">
      {track.video && <Picture record={{ id: 0, picture: pictureOf([track.video]) }} />}
    </span>
  )
}
