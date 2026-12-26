import { useLayoutEffect, useRef } from 'react'
import useShopStore from '../stores/useShopStore'

/**
 * A price that changes by itself, on a sheet or a basket already on screen, rests a moment
 * before Buy takes a tap: that tap was for the price before.
 * `what`: the record or the lines shown. `amount`: their price now, or nothing.
 */
export default function useSettle(what, amount) {
  const before = useRef({})
  useLayoutEffect(() => {
    const last = before.current
    if (last.what === what && !amount) return
    if (last.what === what && last.amount && last.amount !== amount) useShopStore.getState().settle()
    before.current = { what, amount }
  }, [what, amount])
}
