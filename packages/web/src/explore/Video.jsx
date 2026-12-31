import usePlayerStore from '../stores/usePlayerStore'
import YouTubeFrame from '../player/YouTubeFrame'
import { t } from '../lib/words'
import './explore.css'

export default function Video({ section }) {
  const track = usePlayerStore((s) => s.video)
  const denied = usePlayerStore((s) => s.youtube === 'no')
  if (denied) return <button className="link" onClick={() => usePlayerStore.getState().ask()}>{t('YouTube choice')}</button>
  if (track?.section !== section || track.inspector) return null
  return <section className="compact-video">
    <YouTubeFrame track={track} />
    <button className="link" onClick={() => usePlayerStore.getState().quit()}>{t('Close')}</button>
  </section>
}
