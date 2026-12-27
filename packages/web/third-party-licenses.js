import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = import.meta.dirname
const MODULES = join(HERE, 'node_modules')

// Bundled into the service worker by vite-plugin-pwa.
const SERVICE_WORKER = [
  'workbox-cacheable-response', 'workbox-core', 'workbox-expiration', 'workbox-precaching',
  'workbox-routing', 'workbox-strategies', 'idb',
]
const FONTS = ['SpaceGrotesk']

/** The text of a file; of the first one that has such a name, for a pattern. */
function read(folder, name) {
  const file = name instanceof RegExp ? readdirSync(folder).find((f) => name.test(f)) : name
  if (!file) throw new Error(`No ${name} in ${folder}`)
  return readFileSync(join(folder, file), 'utf8').trim()
}

const safe = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')

/** The list as a page: a phone shows it at a size one can read, with the way back to the map. */
const page = (list) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Third-party licences | DiscoWorld</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
@font-face { font-family: "Space Grotesk"; src: url(/fonts/SpaceGrotesk-Variable.woff2) format("woff2"); font-weight: 300 700; font-display: swap }
body { max-width: 72ch; margin: 0 auto; padding: 0 max(20px, env(safe-area-inset-right)) 48px max(20px, env(safe-area-inset-left)); background: #fcfdfc; color: #15201e; font: 400 1rem/1.5 "Space Grotesk", system-ui, sans-serif }
a { display: inline-flex; align-items: center; min-height: 52px; color: inherit; font-weight: 600 }
h1 { margin: 12px 0; font-size: 1.875rem; font-weight: 600; line-height: 1.12 }
h2 { margin: 32px 0 8px; font-size: 1.0625rem; font-weight: 600; overflow-wrap: anywhere }
pre { margin: 0; font: 400 .875rem/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere }
</style>
</head>
<body>
<a href="/">Back to the map</a>
<h1>Third-party licences</h1>
${safe(list).split(/^## /m).slice(1).map((part) => part.split(/\n+([^]*)/))
    .map(([title, text]) => `<h2>${title}</h2>\n<pre>${text.trim()}</pre>`).join('\n')}
</body>
</html>
`

/**
 * Completes the list that the `build.license` option writes, and makes a page of it. That one holds the packages
 * of the JavaScript, not their NOTICE files, nor the libraries of the service worker, nor
 * the fonts and the borders of the Cities view. The site links to this list: when a text
 * is missing, the build stops.
 */
export default function completeLicenses(fileName) {
  return {
    name: 'complete-licenses',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      // A title with nothing under it: the npm package has no licence file, ours comes from its source repository.
      const list = `${read(dir, fileName)}\n`.replace(/^## (.+)\n+(?=## |(?![^]))/gm, (_, title) => {
        const file = `${title.split(' - ')[0].replace('@', '').replace('/', '-')}.txt`
        return `## ${title}\n\n${read(join(HERE, 'licenses'), file)}\n\n`
      })
      const parts = []
      const folders = Object.values(bundle).flatMap((chunk) => chunk.moduleIds ?? [])
        .map((id) => id.match(/^\/.*\/node_modules\/(@[^/]+\/)?[^/]+/)?.[0])
      for (const folder of new Set(folders.filter(Boolean))) {
        if (!readdirSync(folder).some((f) => /^notice/i.test(f))) continue
        parts.push([`${JSON.parse(read(folder, 'package.json')).name}, notice`, read(folder, /^notice/i)])
      }
      for (const name of SERVICE_WORKER) {
        const { version, license } = JSON.parse(read(join(MODULES, name), 'package.json'))
        parts.push([`${name} - ${version} (${license})`, read(join(MODULES, name), /^licen[cs]e/i)])
      }
      for (const font of FONTS) {
        parts.push([`${font}, font`, read(join(HERE, 'public', 'fonts'), `OFL-${font}.txt`)])
      }
      parts.push(['world-atlas, the country borders', read(join(HERE, 'public', 'geo'), 'LICENSE-world-atlas.txt')])
      const more = parts.map(([title, text]) => `## ${title}\n\n${text}\n`)
      const whole = [list, ...more].join('\n')
      writeFileSync(join(dir, fileName), whole)
      writeFileSync(join(dir, fileName.replace('.txt', '.html')), page(whole))
    },
  }
}
