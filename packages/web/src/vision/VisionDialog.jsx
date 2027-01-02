import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import YouTubeFrame from '../player/YouTubeFrame'
import usePlayerStore from '../stores/usePlayerStore'
import { useCopy } from './words'
import Vision from './Vision'

// Mount only after consent. The browse page keeps its query and its player
// store, while the sole visible frame belongs to the inspector.
function ArchivePlayer({ clip, controlRef, report }) {
  const t = useCopy()
  const [request] = useState(() => ({
    video: clip.id, title: clip.title, section: 'browse', inspector: true,
  }))
  const active = usePlayerStore(s => s.video === request)
  const status = usePlayerStore(s => s.status)
  useEffect(() => {
    report(active ? status : 'failed')
    if (active) controlRef.current = () => usePlayerStore.getState().toggle()
    return () => { controlRef.current = null }
  }, [active, status, report, controlRef])
  const unavailable = usePlayerStore(s => !!s.gone[clip.id])
  useLayoutEffect(() => {
    // A new explicit tap may retry a failed request. Store updates alone
    // must never start another attempt or interrupt a healthy player.
    const player = usePlayerStore.getState()
    if (player.video !== request) player.playVideo(request)
  }, [clip, request])
  useLayoutEffect(() => () => {
    const player = usePlayerStore.getState()
    if (player.video === request) player.quit()
  }, [request])
  if (active) return <YouTubeFrame track={request} />
  return <div role="status">
    {unavailable && <p>{t('This video does not play here.')}</p>}
    <button onClick={() => usePlayerStore.getState().playVideo(request)}>{t('Try again')}</button>
  </div>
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
