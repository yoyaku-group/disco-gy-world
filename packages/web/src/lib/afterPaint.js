/** What was touched or opened shows first: `run` comes once the next frame is on screen. */
const afterPaint = (run) => requestAnimationFrame(() => setTimeout(run))

export default afterPaint
