// Owner: lot 2 (shop). viewOf() for a component: drawn again when it changes.
import { useShallow } from 'zustand/react/shallow'
import useShopStore from '../stores/useShopStore'
import { viewOf } from './offer'

export default function useView(record) {
  return useShopStore(useShallow((s) => viewOf(record, s)))
}
