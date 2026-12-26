// What a visitor who came before gets once a newer version is online. The only tests with
// the service worker: a small server gives the built site, then the same build under other
// names, by the rules of nginx.conf.
import { Buffer } from 'node:buffer'
import http from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from './fixtures.js'

test.use({ serviceWorkers: 'allow' })

const DIST = resolve(import.meta.dirname, '../dist')
const TYPES = {
  html: 'text/html', js: 'application/javascript', css: 'text/css', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', txt: 'text/plain',
}
const isText = (name) => /\.(html|js|css)$/.test(name)

/** The files of the build: { '/index.html': Buffer }. */
function build() {
  const names = readdirSync(DIST, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
  return Object.fromEntries(names.map((name) => [name.slice(DIST.length), readFileSync(name)]))
}

/** The same build as a later version: other names in /assets/, another number. */
function later(files) {
  const number = String(files['/index.html']).match(/map\.json\?v=([^"]+)"/)[1]
  const changes = Object.keys(files).filter((name) => name.startsWith('/assets/'))
    .map((name) => name.slice('/assets/'.length).replace(/\.\w+$/, ''))
    .map((stem) => [stem, `${stem.slice(0, -4)}next`])
  changes.push([number, `${number}next`])
  const renamed = (text) => changes.reduce((sum, [from, to]) => sum.replaceAll(from, to), text)
  const next = Object.fromEntries(Object.entries(files)
    .map(([name, body]) => [renamed(name), isText(name) ? Buffer.from(renamed(String(body))) : body]))
  next['/sw.js'] = Buffer.from(String(next['/sw.js']).replace(/(url:"index\.html",revision:")\w+/, '$1next'))
  return next
}

/** The site as it was until December 2026, in small: it never asks before it changes. */
const BEFORE = {
  '/index.html': `<!doctype html><h1>The old site</h1><p></p><script>
    const say = (text) => { document.querySelector('p').textContent = text }
    localStorage.setItem('discoworld-discogs-cache', '{}')
    fetch('/data/world.json').then((r) => r.json()).then(() => say('The old map'), () => say('Failed to load'))
    const workers = navigator.serviceWorker
    const before = workers.controller
    workers.addEventListener('controllerchange', () => { if (before) location.reload() })
    workers.register('/sw.js').then((r) => r.update())
  </script>`,
  '/sw.js': `
    const PAGE = 'workbox-precache-v2-' + self.registration.scope
    self.addEventListener('install', (event) => {
      self.skipWaiting()
      event.waitUntil(caches.open(PAGE).then((cache) => cache.add('/index.html')))
    })
    self.addEventListener('activate', (event) => event.waitUntil(clients.claim()))
    self.addEventListener('fetch', (event) => {
      if (event.request.mode === 'navigate') event.respondWith(caches.match('/index.html'))
    })`,
  '/data/world.json': '{}',
}

const site = test.extend({
  /** `online.is(files)` puts a version online. `online.address` is where it stands. */
  online: async ({ baseURL }, run) => {
    let files = {}
    const pages = Number(new URL(baseURL).port)
    const server = http.createServer((request, response) => {
      const { pathname } = new URL(request.url, 'http://site')
      if (/^\/(api|genre|record)\//.test(pathname) || (/^\/data\/(map|genres|cities)\.json$/.test(pathname) && files !== BEFORE)) {
        const asked = http.request({ host: '127.0.0.1', port: pages, path: request.url, method: request.method, headers: request.headers },
          (answer) => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response) })
        asked.on('error', () => response.destroy())
        return request.pipe(asked)
      }
      const body = files[pathname] ?? (/^\/(assets|data)\//.test(pathname) ? null : files['/index.html'])
      const name = files[pathname] ? pathname : '/index.html'
      response.writeHead(body ? 200 : 404, { 'content-type': TYPES[name.split('.').pop()] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
      response.end(body ?? 'Not found')
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    await run({
      address: `http://visitor.localhost:${server.address().port}/`,
      is: (version) => { files = version },
    })
    server.closeAllConnections()
    server.close()
  },
})

const start = (page) => page.getByRole('button', { name: /^Start with / })
const press = (locator) => (test.info().project.use.hasTouch ? locator.tap() : locator.click())
/** The worker answers for the page. */
const kept = (page) => page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
const version = (page) => page.locator('script[type="module"][src*="/assets/"]').getAttribute('src')

/** Two visits of a version: from the second one on, the worker gives the page. */
async function visited(page, address) {
  await page.goto(address)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await kept(page)
}

site('the old site gives way to the new one by itself', async ({ page, online }) => {
  online.is(BEFORE)
  await visited(page, online.address)
  await expect(page.locator('p')).toHaveText('The old map')
  online.is(build())
  await page.goto(online.address)
  await expect(start(page)).toBeVisible()
  await page.reload()
  await expect(start(page)).toBeVisible()
  await expect.poll(() => page.evaluate(() => caches.keys())).not.toContainEqual(expect.stringMatching(/^workbox-precache/))
  // What it kept of Discogs on the device goes with it.
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('discoworld-')))).toEqual([])
})

site('a new version waits for a yes, then stands', async ({ page, online }) => {
  const one = build()
  const two = later(one)
  online.is(one)
  await visited(page, online.address)
  await expect(start(page)).toBeVisible()
  const first = await version(page)
  online.is(two)
  await page.goto(online.address)
  const note = page.locator('[data-part="Note"]')
  await expect(note).toContainText('A new version is ready.')
  expect(await version(page)).toBe(first)
  await press(note.getByRole('button', { name: 'Reload' }))
  await expect.poll(() => version(page).catch(() => first)).not.toBe(first)
  await expect(start(page)).toBeVisible()
})

site('a view that left with the old version opens in the new one', async ({ page, online }) => {
  const one = build()
  online.is(one)
  await visited(page, online.address)
  const first = await version(page)
  online.is(later(one))
  await page.goto(online.address)
  await expect(start(page)).toBeVisible()
  await press(page.getByRole('button', { name: 'Cities', exact: true }))
  await expect.poll(() => version(page).catch(() => first)).not.toBe(first)
  await expect(page).toHaveURL(/view=earth/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tap a city. Hear it.')
  await expect(page.getByText('This browser cannot draw the 3D world')).toHaveCount(0)
})

// The page of a first visit came before the service worker: nothing answers for it.
site('a tab of the first visit takes the new version too', async ({ page, online }) => {
  const one = build()
  online.is(one)
  await page.goto(online.address)
  await expect(start(page)).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const first = await version(page)
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBe(null)
  const two = later(one)
  online.is(two)
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update() })
  await press(page.locator('[data-part="Note"]').getByRole('button', { name: 'Reload' }))
  await expect.poll(() => version(page).catch(() => first)).not.toBe(first)
  await expect(start(page)).toBeVisible()
})

site('a view that left opens in a tab of the first visit', async ({ page, online }) => {
  const one = build()
  online.is(one)
  await page.goto(online.address)
  await expect(start(page)).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const first = await version(page)
  online.is(later(one))
  await press(page.getByRole('button', { name: 'Cities', exact: true }))
  await expect.poll(() => version(page).catch(() => first)).not.toBe(first)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tap a city. Hear it.')
})
