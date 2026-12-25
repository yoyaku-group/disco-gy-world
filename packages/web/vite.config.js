import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import completeLicenses from './third-party-licenses.js'

// Pages written by the API (packages/api/pages), not by this app.
const API = `http://localhost:${process.env.E2E_API_PORT || 8787}`
const PAGES = {
  '/api': API,
  '^/(genre|record)/': API,
  '^/(genres|(fr/)?(legal|privacy)|credits)/?(\\?|$)': API,
  '^/sitemap\\.xml(\\?|$)': API,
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
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'DiscoWorld: a map of electronic music',
        short_name: 'DiscoWorld',
        description: 'A 3D map of the genres of electronic music.',
        lang: 'en',
        theme_color: '#0a0a0f',
        background_color: '#0a0a0f',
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
        // ttf included — the troika label font is a .ttf and MUST be cached
        // for offline (woff2 blanks the 3D world, see tokens/labels.js).
        globPatterns: ['**/*.{js,css,html,svg,ttf,woff,woff2}'],
        // The map lives at "/" only. Without this the service worker also answers
        // with it for the plain pages, the licences and the files to download.
        navigateFallbackAllowlist: [/^\/(\?|$)/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // World data — NEVER precache these with revision:null: that froze
            // world.json forever, so returning users got stale data the newer
            // render code choked on → black world on soft-reload while a hard
            // reload (bypassing the SW) worked. NetworkFirst keeps data fresh
            // and still falls back to cache when offline.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/data/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'world-data',
              networkTimeoutSeconds: 5,
              plugins: [wholeFile],
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [0, 200] }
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
    // Every page links to this file.
    license: { fileName: 'third-party-licenses.txt' },
    // Exclude postfx from modulepreload — it's desktop-only and lazy-loaded
    // via React.lazy() in App.jsx, so preloading forces mobile to download
    // ~397 KB gzip it will never execute (audit 2026-04-17 AGENT-E).
    modulePreload: {
      resolveDependencies: (_filename, deps) => deps.filter((d) => !d.includes('postfx-')),
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          // React core
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'react-vendor'
          // Globe view (earth mode) — isolates globe.gl's huge d3/topojson/three-globe deps
          if (id.includes('globe.gl') || id.includes('three-globe') || id.includes('topojson-client')) return 'globe'
          if (id.includes('/d3-') || id.match(/node_modules\/d3-[a-z]+/)) return 'globe'
          // Three.js core + ecosystem — shared between earth and genre views
          if (
            id.includes('node_modules/three/') ||
            id.includes('three-stdlib') ||
            id.includes('three-mesh-bvh') ||
            id.includes('three-conic-polygon') ||
            id.includes('three-geojson-geometry') ||
            id.includes('three-render-objects') ||
            id.includes('troika-')
          ) return 'three'
          // R3F
          if (id.includes('@react-three/fiber') || id.includes('@react-three/drei')) return 'r3f'
          // Postprocessing (pmndrs) — only needed on desktop bloom
          if (id.includes('@react-three/postprocessing') || id.includes('node_modules/postprocessing/')) return 'postfx'
          // gsap / maath — animation helpers
          if (id.includes('node_modules/gsap/') || id.includes('node_modules/maath/')) return 'anim'
          // zustand — tiny, keep in main bundle
        }
      }
    }
  }
})
