// Owner: lot 1 (shell). Anonymous counters: one word per event, nothing about the visitor.
const EVENTS = new Set(['genre_open', 'record_open', 'listen', 'basket_add', 'handoff', 'handoff_refused'])

let missing = false // an API without the route is not asked again

export function pulse(event) {
  if (missing || !EVENTS.has(event)) return
  try {
    fetch('/api/pulse', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event }),
      keepalive: true, // "handoff" leaves with the page
    }).then((r) => { if (r.status === 404 || r.status === 405) missing = true }).catch(() => {})
  } catch { /* a counter never breaks anything */ }
}
