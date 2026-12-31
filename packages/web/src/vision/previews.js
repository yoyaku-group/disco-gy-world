// Thumbnails share three slots. Leave capacity for the physical object
// (including multi-disc editions) and for another visitor on the same WiFi.
const queued = new Set()
let active = 0

function pump() {
  while (active < 3 && queued.size) {
    const next = queued.values().next().value
    queued.delete(next)
    active++
    next()
  }
}

export function loadPreview(image, url, failed) {
  let running = false, disposed = false
  let retry, observer
  function finish() {
    image.onload = image.onerror = null
    if (running) { active--; running = false }
    pump()
  }
  function begin() {
    running = true
    image.onload = finish
    image.onerror = () => {
      finish()
      if (retry !== undefined) failed()
      else retry = setTimeout(schedule, 950)
    }
    // WebKit can suppress a second assignment of the same failed URL,
    // even for a transient 503 with no-store. Revisit the same key once.
    if (retry === undefined) image.src = url
    else {
      const next = new URL(url, document.baseURI)
      next.searchParams.set('retry', '1')
      image.src = next.href
    }
  }
  function schedule() {
    if (disposed || running) return
    observer?.disconnect()
    queued.add(begin)
    pump()
  }
  if (window.IntersectionObserver) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) schedule()
    }, { rootMargin: '180px' })
    observer.observe(image)
  } else schedule()
  return () => {
    disposed = true
    observer?.disconnect()
    queued.delete(begin)
    clearTimeout(retry)
    finish()
    image.removeAttribute('src')
  }
}
