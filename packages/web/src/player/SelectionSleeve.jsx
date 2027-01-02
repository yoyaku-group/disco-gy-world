// A sleeve of our selection: the picture of its video, or a drawn record in the
// family's colour; the video stands here while it plays.
// Props: track (shape of genres.json records), front (boolean).
// States: drawn record, video, no video, video gone, "Videos are switched off".
import usePlayerStore from '../stores/usePlayerStore'
import { langOf, t, useLanguage } from '../lib/words'
import useFamilyColour from './useFamilyColour'
import { sameTrack } from './tracks'
import { PlayIcon } from './icons'
import SelectionDisc from './SelectionDisc'
import YouTubeFrame from './YouTubeFrame'

export default function SelectionSleeve({ track, front = false }) {
  useLanguage()
  const showing = usePlayerStore((s) => front && s.youtube === 'yes' && sameTrack(s.video, track))
  const off = usePlayerStore((s) => s.youtube === 'no')
  const gone = usePlayerStore((s) => !!s.gone[track.video])
  const colour = useFamilyColour(track)
  const say = (english, values) => <span lang={langOf(english)}>{t(english, values)}</span>

  // A tap on a control of the sleeve is not a tap on the sleeve.
  const tap = (run) => (event) => {
    event.stopPropagation()
    run(usePlayerStore.getState())
  }

  let act = null
  if (!track.video) act = <p className="sel-note soft">{say('No video for this record.')}</p>
  else if (gone) act = <p className="sel-note soft">{say('This video does not play here.')}</p>
  else if (off) {
    act = (
      <div className="sel-off">
        <p className="soft">{say('Videos are switched off.')}</p>
        {front && (
          <button type="button" className="btn btn-outline" onClick={tap((p) => p.ask())}>
            {say('Change my choice')}
          </button>
        )}
      </div>
    )
  } else if (front) {
    act = (
      <button
        type="button"
        className="btn btn-dark"
        aria-label={t('Play the video: {artist}, {title}', { artist: track.artist, title: track.title })}
        lang={langOf('Play the video')}
        onClick={tap((p) => p.playVideo(track))}
      >
        <PlayIcon /> {t('Play the video')}
      </button>
    )
  }

  return (
    <div
      className="sel-sleeve"
      data-part="SelectionSleeve"
      data-front={front || undefined}
      data-video={showing || undefined}
      style={{ '--family': colour }}
    >
      {showing ? <YouTubeFrame track={track} /> : (
        <div className="sel-drawn">
          <p className="sel-kind">{say('The selection, listening only')}</p>
          <SelectionDisc track={track} />
          {act}
        </div>
      )}
    </div>
  )
}
