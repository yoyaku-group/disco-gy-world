// Owner: lot 3 (player). Whether something hides the video, and how to bring it clear.

// Where the player is looked at: something else there covers it. Its top may leave
// the screen by a third before it counts.
const POINTS = [[0.5, 0.5], [0.1, 0.35], [0.9, 0.35], [0.1, 0.96], [0.5, 0.96], [0.9, 0.96]]

export function isCovered(frame) {
  const box = frame.getBoundingClientRect()
  if (!box.width || !box.height || !document.elementFromPoint) return false
  return POINTS.some(([x, y]) => {
    const found = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)
    return !found || !frame.contains(found)
  })
}

/** Bring the whole player on screen, clear of the dock that sticks under it. */
export function reveal(frame) {
  const scroller = frame.closest('.layer') ?? document.scrollingElement
  if (!scroller) return
  const box = frame.getBoundingClientRect()
  const dock = frame.closest('section')?.querySelector('.dock')?.getBoundingClientRect()
  const under = dock && dock.left < box.right && dock.right > box.left && dock.top > box.top ? dock.top : Infinity
  const hidden = box.bottom - Math.min(under, window.innerHeight)
  // Never so far that the top of the player leaves the screen.
  const room = box.top - Math.max(scroller.getBoundingClientRect?.().top ?? 0, 0)
  if (hidden > 0 && room > 0) scroller.scrollTop += Math.ceil(Math.min(hidden, room))
}
