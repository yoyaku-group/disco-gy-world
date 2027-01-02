// What the shop says of the record in front: flat or not, its sleeve, its labels and grooves.
// One small question for each, on a phone too: before the answer nobody knows whether the
// record may be shown with a disc.
import { useEffect, useState } from 'react'
import { shopApi } from '../lib/shopApi'
import { isFlat, sleeveOf } from './pressing'

/** [edition, ask again]. The edition is null while the answer is on its way, and not `verified` without one. */
export default function useEdition(sku) {
  const [edition, setEdition] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const here = edition?.sku === sku ? edition : null
  const verified = here?.verified === true
  useEffect(() => {
    if (!sku || verified) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      const next = { sku }
      try {
        const [answer, { applyViewerPayload }] = await Promise.all([
          shopApi.vinyl(sku, { signal }), import('#vinyl-payload'),
        ])
        if (signal.aborted) return
        if (answer.data?.sku !== sku) return setEdition(next)
        next.flat = isFlat(answer.data)
        next.sleeve = sleeveOf(answer.data)
        await applyViewerPayload({
          loadAssets(assets) { next.assets = assets },
          loadGrooves(tracks) { next.tracks = tracks },
        }, answer.data, { presentation: 'deck' })
        next.payload = answer.data
        next.discs = answer.data.disc_count
        next.format = answer.data.disc_format
        next.verified = true
      } catch { /* The edition is optional. Playback and the track list stand alone. */ }
      if (!signal.aborted) setEdition(next)
    }, 140)
    return () => { clearTimeout(timer); controller.abort() }
  }, [sku, verified, attempt])
  return [here, () => setAttempt((n) => n + 1)]
}
