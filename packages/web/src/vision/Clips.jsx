import useYouTube, { HOST } from '../player/youtube'
import { Icon } from './Objects'
import { useCopy } from './words'

// A single visible player sits outside both scrolling lists. Changing the
// tab or inspecting the other side must not remount it or hide its controls.
export function ListeningPanel({ chosen, close, Player }) {
  const t = useCopy()
  const allowed = useYouTube(s => s.answer?.choice === 'yes')
  const choose = useYouTube(s => s.choose)
  if (!allowed) return <section className="dv-now dv-consent" aria-label="YouTube">
      <strong>{chosen.title || 'YouTube'}</strong>
      <p>{t('YouTube will receive your IP address and may use cookies.')}</p>
      <button onClick={() => choose('yes')}>{t('Allow YouTube')}</button>
      <button onClick={close}>{t('Cancel')}</button>
    </section>
  return <section className="dv-now dv-video" aria-label="YouTube">
    {Player ? <Player key={chosen.id} clip={chosen} /> :
      <iframe title={chosen.title || 'YouTube'} key={chosen.id}
      referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen"
      src={HOST + '/embed/' + chosen.id + '?playsinline=1&autoplay=1'} />}
    <div>
      <button onClick={close} title={t('Close video')} aria-label={t('Close video')}><Icon name="close" /></button>
      <button onClick={() => { choose('no'); close() }} title={t('YouTube choice')} aria-label={t('YouTube choice')}>
        <Icon name="privacy" />
      </button>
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
