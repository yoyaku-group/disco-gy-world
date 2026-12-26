// Owner: lot 3 (player). A sleeve of our selection: a drawn record in the family's
// colour, never a cover; the video stands here while it plays.
// Props: track (shape of genres.json records), front (boolean).
// States: drawn record, video, no video, video gone, "YouTube is off here".
import usePlayerStore from '../stores/usePlayerStore'
import { langOf, t, useLanguage } from '../lib/words'
import useFamilyColour from './useFamilyColour'
import { sameTrack } from './tracks'
import { PlayIcon } from './icons'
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
  else if (gone) act = <p className="sel-note soft">{say('This video is gone from YouTube.')}</p>
  else if (off) {
    act = (
      <div className="sel-off">
        <p className="soft">{say('YouTube is off here.')}</p>
        {front && (
          <button type="button" className="btn btn-outline" onClick={tap((p) => p.ask(null))}>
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
        aria-label={t('Play on YouTube: {artist}, {title}', { artist: track.artist, title: track.title })}
        lang={langOf('Play on YouTube')}
        onClick={tap((p) => p.playVideo(track))}
      >
        <PlayIcon /> {t('Play on YouTube')}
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
          <span className="sel-disc" aria-hidden="true" />
          {act}
        </div>
      )}
    </div>
  )
}
