import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import YouTubeFrame from '../player/YouTubeFrame'
import usePlayerStore from '../stores/usePlayerStore'
import { useCopy } from './words'
import Vision from './Vision'

// Mount only after consent. The browse page keeps its query and its player
// store, while the sole visible frame belongs to the inspector.
function ArchivePlayer({ clip }) {
  const t = useCopy()
  const [request] = useState(() => ({
    video: clip.id, title: clip.title, section: 'browse', inspector: true,
  }))
  const active = usePlayerStore(s => s.video === request)
  useLayoutEffect(() => {
    usePlayerStore.getState().playVideo(request)
    return () => {
      const player = usePlayerStore.getState()
      if (player.video === request) player.quit()
    }
  }, [request])
  return active ? <YouTubeFrame track={request} />
    : <p role="status">{t('YouTube does not play this video here.')}</p>
}

export default function VisionDialog({ releaseId, close }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(<dialog ref={ref} className="dv-dialog" aria-label="DiscoVision"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <Vision releaseId={releaseId} close={close} Player={ArchivePlayer} />
  </dialog>, document.body)
}
