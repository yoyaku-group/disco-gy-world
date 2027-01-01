import useYouTube, { HOST } from '../player/youtube'
import { Icon } from './Objects'
import { useCopy } from './words'

// A single visible player sits outside both scrolling lists. Changing the
// tab or inspecting the other side must not remount it or hide its controls.
export function ListeningPanel({ chosen, close, Player }) {
  const t = useCopy()
  const off = useYouTube(s => s.answer?.choice === 'no')
  const choose = useYouTube(s => s.choose)
  if (off) return <section className="dv-now dv-consent" aria-label={t('Player')}>
      <strong>{chosen.title}</strong>
      <p>{t('Videos are switched off.')}</p>
      <button onClick={() => choose('yes')}>{t('Switch them on')}</button>
      <button onClick={close}>{t('Cancel')}</button>
    </section>
  return <section className="dv-now dv-video" aria-label="YouTube">
    {Player ? <Player key={chosen.id} clip={chosen} /> :
      <iframe title={chosen.title || 'YouTube'} key={chosen.id}
      referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen"
      src={HOST + '/embed/' + chosen.id + '?playsinline=1&autoplay=1'} />}
    <div>
      <button onClick={close} title={t('Close video')} aria-label={t('Close video')}><Icon name="close" /></button>
    </div>
  </section>
}

export default function Clips({ item, chosen, listen }) {
  const t = useCopy()
  if (!item.videos.length) return <p>{t('No videos for this edition.')}</p>
  return <div className="dv-clips">
    <p>{t('Videos belong to the release.')}</p>
    {item.videos.map(clip => <button key={clip.id} aria-pressed={clip.id === chosen?.id} onClick={() => listen(clip)}>
      <Icon name="video" />{clip.title || t('Play video')}
    </button>)}
  </div>
}
