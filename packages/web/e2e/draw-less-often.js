/** Without a graphics card the processor draws the map: a picture a second is enough for a test. */
export default function drawLessOften() {
  window.requestAnimationFrame = draw => setTimeout(() => draw(performance.now()), 1000)
  window.cancelAnimationFrame = clearTimeout
}
