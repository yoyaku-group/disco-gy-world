/** In a line that scrolls sideways, the pressed button comes to the middle. The page stays still. */
export function inSight(line) {
  const button = line?.querySelector('[aria-pressed="true"]')
  if (!button || line.scrollWidth <= line.clientWidth) return
  const [a, b] = [line.getBoundingClientRect(), button.getBoundingClientRect()]
  line.scrollLeft += b.left + b.width / 2 - a.left - a.width / 2
}
