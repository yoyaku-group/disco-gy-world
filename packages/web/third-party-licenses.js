import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = import.meta.dirname
const MODULES = join(HERE, 'node_modules')

// Bundled into the service worker by vite-plugin-pwa.
const SERVICE_WORKER = [
  'workbox-cacheable-response', 'workbox-core', 'workbox-expiration', 'workbox-precaching',
  'workbox-routing', 'workbox-strategies', 'idb',
]
const FONTS = ['SpaceGrotesk', 'JetBrainsMono']

/** The text of a file; of the first one that has such a name, for a pattern. */
function read(folder, name) {
  const file = name instanceof RegExp ? readdirSync(folder).find((f) => name.test(f)) : name
  if (!file) throw new Error(`No ${name} in ${folder}`)
  return readFileSync(join(folder, file), 'utf8').trim()
}

/**
 * Completes the list that the `build.license` option writes. That one holds the packages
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
      writeFileSync(join(dir, fileName), [list, ...more].join('\n'))
    },
  }
}
