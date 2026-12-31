import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import Vision from './Vision'

export default function VisionDialog({ releaseId, close, play }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(<dialog ref={ref} className="dv-dialog" aria-label="DiscoVision"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <Vision releaseId={releaseId} close={close} play={(clip, id) => { close(); play(clip, id) }} />
  </dialog>, document.body)
}
