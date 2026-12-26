// Owner: lot 1 (shell).

/**
 * Calls `run` on the frame after one of the elements changed size; returns the end.
 * Reading the layout inside the browser's own report of sizes, Safari's engine now
 * and then reports a loop of sizes and raises an error.
 */
export default function afterResize(elements, run) {
  let frame = 0
  const watcher = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(run)
  })
  for (const element of elements) watcher.observe(element)
  return () => {
    cancelAnimationFrame(frame)
    watcher.disconnect()
  }
}
