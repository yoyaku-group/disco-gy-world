import { useState } from 'react'
import useYouTube, { HOST } from '../player/youtube'
import { Icon } from './Objects'
import { useCopy } from './words'

// A release clip has no groove identity. Nothing contacts YouTube until
// the visitor expressly chooses a video, including on an autoplay-capable phone.
export default function Clips({ item, play }) {
  const t = useCopy()
  const [chosen, set] = useState(null)
  const allowed = useYouTube(s => s.answer?.choice === 'yes')
  const choose = useYouTube(s => s.choose)
  if (!item.videos.length) return <p>{t('No videos for this edition.')}</p>
  return <div className="dv-clips">
    {!chosen && <p>{t('Videos belong to the release.')}</p>}
    {chosen && !allowed && <div className="dv-consent">
      <p>{t('YouTube will receive your IP address and may use cookies.')}</p>
      <button onClick={() => choose('yes')}>{t('Allow YouTube')}</button>
      <button onClick={() => set(null)}>{t('Cancel')}</button>
    </div>}
    {chosen && allowed && <>
      <iframe title={chosen.title || 'YouTube'} key={chosen.id}
        referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen"
        src={HOST + '/embed/' + chosen.id + '?playsinline=1&autoplay=1'} />
      <div className="dv-consent">
        <button onClick={() => set(null)}>{t('Close video')}</button>
        <button onClick={() => { choose('no'); set(null) }}>{t('YouTube choice')}</button>
      </div>
    </>}
    {item.videos.map(clip => <button key={clip.id} aria-pressed={clip === chosen} onClick={() => play ? play(clip, item.id) : set(clip)}>
      <Icon name="video" />{clip.title || t('Play video')}
    </button>)}
  </div>
}
