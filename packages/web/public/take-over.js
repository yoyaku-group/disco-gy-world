// Runs in the service worker (vite.config.js, `importScripts`). A new version waits for the
// visitor's yes. One case cannot wait: the site as it was until December 2026 is still in
// this browser. It never asks, and its page cannot read the files of today. Its worker kept
// the page under "workbox-precache"; ours says "discoworld-precache", and removes the other.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.keys().then((names) => {
    if (names.some((name) => name.startsWith('workbox-precache'))) return self.skipWaiting()
  }))
})
