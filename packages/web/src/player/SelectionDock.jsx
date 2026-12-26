// Owner: lot 3 (player). The dock of a track of our selection: "Not sold here",
// "Listening only", "Find it on Discogs".
// Props: track. States: with or without a Discogs id.
import { langOf, t, useLanguage } from '../lib/words'
import { OutIcon } from './icons'

export default function SelectionDock({ track }) {
  useLanguage()
  const say = (english) => <span lang={langOf(english)}>{t(english)}</span>
  return (
    <div className="selection-dock" data-part="SelectionDock">
      <p>
        <b>{say('Not sold here')}</b>
        <span className="soft">{say('Listening only')}</span>
      </p>
      {Number(track.discogsId) > 0 && (
        <a className="link" href={`https://www.discogs.com/release/${Number(track.discogsId)}`}>
          {say('Find it on Discogs')} <OutIcon />
        </a>
      )}
    </div>
  )
}
