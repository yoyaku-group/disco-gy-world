// Where the records of the crate stand (Crate.jsx).

export const BEHIND = 9 // records drawn behind the one in front

/** Where a record stands, `d` places behind the front (negative: already seen). */
export function place(d) {
  if (d < 0) {
    const fall = Math.min(1, -d)
    return { transform: `translate3d(0, ${fall * 34 + (-d - fall) * 12}%, ${fall * 120}px) rotateX(${-fall * 74}deg)`, opacity: Math.max(0, 1 - Math.max(0, -d - 1) / 2) }
  }
  const lift = Math.max(0, 1 - d)
  return { transform: `translate3d(0, ${-d * 10 + lift * 2}%, ${-d * 46}px) rotateX(${(1 - lift) * 5}deg)`, opacity: Math.min(1, BEHIND - d), '--dim': Math.min(.55, Math.max(0, d) * .06) }
}
