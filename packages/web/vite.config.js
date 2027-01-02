import process from 'node:process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import completeLicenses from './third-party-licenses.js'

// Pages written by the API (packages/api/pages), not by this app.
const API = `http://localhost:${process.env.E2E_API_PORT || 8787}`
const PAGES = {
  '/api': API,
  '^/((fr/)?genre|record)/': API,
  '^/((fr/)?(genres|legal|privacy)|credits)/?(\\?|$)': API,
  '^/sitemap\\.xml(\\?|$)': API,
  '^/fr/(legal|privacy)/?(\\?|$)': API,
}

// The same number in the page and in the app (src/lib/build.js): an open page can tell that
// the site has moved on (src/lib/renew.js).
const BUILD = process.env.BUILD_ID || Date.now().toString(36)

/** The page says its number, and asks for the font before any script runs. */
const head = {
  name: 'build-and-font',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { name: 'build', content: BUILD }, injectTo: 'head' },
    { tag: 'link', attrs: { rel: 'preload', href: '/fonts/SpaceGrotesk-Variable-latin.woff2', as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' },
  ],
}

/**
 * What the first screen needs is asked for before the app has arrived: src/first.js loads by
 * itself, first. Two tags for one file, which runs once: Safari puts `async` off until the
 * first picture, and the other browsers let the second one wait for the style sheet.
 */
const firstQuestions = {
  name: 'first-questions',
  transformIndexHtml: {
    order: 'post',
    handler(_html, { bundle, path }) {
      if (path === '/time.html' || path === '/vision.html') return // Neither standalone page needs the map.
      const file = Object.values(bundle ?? {}).find((f) => f.name === 'first')?.fileName
      return file && [true, false].map((async) => (
        { tag: 'script', attrs: { type: 'module', async, crossorigin: '', src: `/${file}` }, injectTo: 'head-prepend' }
      ))
    },
  },
}

// MAP_DIR serves the map files of another folder than public/data, for development and
// tests (playwright.config.js points it at the map builder's example).
function mapFrom(folder) {
  const serve = (server) => {
    server.middlewares.use((request, response, next) => {
      const name = request.url.match(/^\/data\/(map|genres|cities)\.json(\?|$)/)?.[1]
      if (!name) return next()
      response.setHeader('content-type', 'application/json')
      response.setHeader('cache-control', 'no-cache')
      response.end(readFileSync(join(folder, `${name}.json`)))
    })
  }
  return { name: 'map-from', configureServer: serve, configurePreviewServer: serve }
}

// For every file the service worker keeps: the page gets it only once it is complete.
// In Safari's engine, leaving the page while a file was passing through blocked the
// service worker: the next page stayed empty for 70 seconds.
const wholeFile = {
  handlerWillRespond: async ({ response }) =>
    // An opaque answer cannot be read. It can only be a file from the cache, so it is complete.
    response.type === 'opaque' ? response : new Response(await response.arrayBuffer(), response),
}

// https://vite.dev/config/
// Official builds supply the canonical @yoyaku/vinyl-viewer source directory.
// Keep its private sources out of the public tree and its heavy scene out of the map.
const vinylSource = process.env.WORLD_VINYL_VIEWER
const vinylModule = (file) => vinylSource
  ? resolve(vinylSource, file)
  : resolve(import.meta.dirname, 'src/vinyl/standalone.js')

export default defineConfig({
  resolve: { dedupe: ['three'], alias: {
    '#edition-scene': vinylSource ? vinylModule('vinyl-viewer.js') : resolve(import.meta.dirname, 'src/vision/static.js'),
    '#edition-object': vinylSource ? vinylModule('discogs-edition.js') : resolve(import.meta.dirname, 'src/vision/static.js'),
    '#vinyl-payload': vinylModule('apply-viewer-payload.js'),
    '#vinyl-compact': vinylModule('compact-finish.js'),
    '#vinyl-geometry': vinylModule('vinyl-appearance-three.js'),
  } },
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    react(),
    firstQuestions,
    head,
    process.env.MAP_DIR && mapFrom(resolve(process.env.MAP_DIR)),
    VitePWA({
      registerType: 'prompt', // "A new version is ready." [Reload], see main.jsx
      // The icons are asked by the system when somebody installs the site, never by a visit.
      includeAssets: ['favicon.svg'],
      includeManifestIcons: false,
      manifest: {
        id: '/',
        name: 'Disco World: a map of electronic music',
        short_name: 'Disco World',
        description: 'A 3D map of the genres of electronic music.',
        lang: 'en',
        theme_color: '#F3F6F5',
        background_color: '#F3F6F5',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        categories: ['music', 'entertainment', 'education'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        cacheId: 'discoworld',
        importScripts: ['take-over.js'],
        globPatterns: ['**/*.{js,css,html,svg,woff,woff2}'],
        // The page has just loaded these files: the service worker takes them from the
        // browser's own store. Their name changes with their content; a font never changes.
        dontCacheBustURLsMatching: /^(assets|fonts)\//,
        // The full font serves the plain pages of the API, not the map; the rest of the font is
        // asked for only by a page that shows a letter outside the English and French ranges.
        globIgnores: [
          'vision.html', 'assets/vision-*', 'assets/Vision*', 'assets/vinyl-viewer-*',
          'assets/vinyl-appearance-*', 'assets/camera-controls*', 'take-over.js',
          'third-party-licenses.html', 'fonts/SpaceGrotesk-Variable.woff2', 'fonts/SpaceGrotesk-Variable-rest.woff2',
        ],
        // The map lives at "/" only. Without this the service worker also answers
        // with it for the plain pages, the licences and the files to download.
        navigateFallbackAllowlist: [/^\/(\?|$)/],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // The rest of the font is kept once a page has shown a letter outside the English
            // and French ranges: a first visit never downloads letters it does not show.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/fonts/SpaceGrotesk-Variable-rest.woff2',
            handler: 'CacheFirst',
            options: {
              cacheName: 'font-rest',
              plugins: [wholeFile],
              expiration: { maxEntries: 1 },
              cacheableResponse: { statuses: [200] }
            }
          },
          {
            // World data — NEVER precache these with revision:null: that froze
            // the map forever, so returning users got stale data the newer
            // render code choked on → black world on soft-reload while a hard
            // reload (bypassing the SW) worked. NetworkFirst keeps data fresh
            // and still falls back to cache when offline.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/data/') && !url.pathname.startsWith('/data/time/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'world-data',
              networkTimeoutSeconds: 5,
              plugins: [wholeFile],
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            // The borders of the countries arrive when Cities is first opened, and do not change.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/geo/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'borders',
              plugins: [wholeFile],
              expiration: { maxEntries: 2 },
              cacheableResponse: { statuses: [200] }
            }
          }
        ]
      }
    }),
    completeLicenses('third-party-licenses.txt')
  ],
  server: { proxy: PAGES },
  preview: { proxy: PAGES },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test-setup.js',
    css: true,
    exclude: ['e2e/**', 'node_modules/**'],
  },
  build: {
    // third-party-licenses.js completes this file, and makes of it the page that the others link to.
    license: { fileName: 'third-party-licenses.txt' },
    rollupOptions: {
      input: ['index.html', 'time.html', 'vision.html'],
      output: {
        // A group also takes everything its modules import, unless a group with a
        // higher priority already owns it. Shared libraries therefore come first:
        // without this React ended up in another file, and every phone downloaded it.
        codeSplitting: {
          groups: [
            { name: 'first', test: /[\\/]src[\\/](first|lib[\\/]build|shop[\\/]front)\.js$/, priority: 70 },
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler|zustand)[\\/]/, priority: 60 },
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]three\.(core|module)\.js/, priority: 50 },
          ],
        },
      },
    },
  },
})
