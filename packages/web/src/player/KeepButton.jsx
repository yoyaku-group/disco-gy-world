// The heart of a record (world-kept).
// Props: record. States: not kept, kept, first time ("Kept on this device..."), removed.
import usePlayerStore from '../stores/usePlayerStore'
import { HeartIcon } from './icons'
import { t, useLanguage } from '../lib/words'

export default function KeepButton({ record }) {
  useLanguage()
  const kept = usePlayerStore((s) => s.kept.some((k) => k.sku === record.sku))
  return (
    <button
      type="button"
      className="keep"
      data-part="KeepButton"
      aria-pressed={kept}
      aria-label={t(kept ? 'Kept on this device. Tap to remove' : 'Keep this record on this device')}
      onClick={() => usePlayerStore.getState().keep(record)}
    >
      <HeartIcon />
    </button>
  )
}
