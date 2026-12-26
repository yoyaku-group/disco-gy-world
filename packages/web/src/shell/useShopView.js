// What the screens of the shell may show of the shop: read
// `health` before `mode`, and no number before the shop has confirmed it.
import useShopStore from '../stores/useShopStore'

const NOT_READ = useShopStore.getState().counts

export default function useShopView() {
  const mode = useShopStore((s) => s.mode)
  const health = useShopStore((s) => s.health)
  const total = useShopStore((s) => s.total)
  const counts = useShopStore((s) => s.counts)
  const heard = useShopStore((s) => s.total !== null || s.counts !== NOT_READ)
  const silent = health !== 'ok'
  const off = !silent && mode === 'off' && heard
  return { silent, off, total, counts, numbers: !silent && mode !== 'off', known: heard || silent }
}
