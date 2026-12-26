// Owner: lot 2 (shop). False while the device says it has no network.
import { useSyncExternalStore } from 'react'

const follow = (changed) => {
  window.addEventListener('online', changed)
  window.addEventListener('offline', changed)
  return () => {
    window.removeEventListener('online', changed)
    window.removeEventListener('offline', changed)
  }
}

export default function useOnline() {
  return useSyncExternalStore(follow, () => navigator.onLine !== false)
}
