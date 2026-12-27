import { resolve } from 'node:path'
import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'
import { stack } from './scripts/stack.js'

const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4173)
const API_PORT = Number(process.env.E2E_API_PORT || 8787)
const SHOP_PORT = Number(process.env.E2E_SHOP_PORT || 8788)
const CI = !!process.env.CI

const phone = devices['iPhone 14 Pro']

// The tests read the invented map of the builder's example, so that a correction of
// the real map changes none of them. Its API styles: scripts/pretend-styles.json.
process.env.MAP_DIR ??= resolve(import.meta.dirname, '../pipeline/tests/fixtures/world_map/expected')

// "*.localhost" resolves to this machine, and the app treats it like any public
// address: the tests see what a real visitor sees.
const ORIGIN = `http://visitor.localhost:${WEB_PORT}`

export default defineConfig({
  testDir: './e2e',
  // The 3D scenes are drawn in software on machines without a graphics card.
  timeout: 240_000,
  // Stop before the CI job limit, which would throw the report away.
  globalTimeout: CI ? 30 * 60_000 : 0,
  expect: { timeout: 45_000 },
  fullyParallel: true,
  workers: 1,
  forbidOnly: CI,
  // A test that only passes on its second try is not green. The second try
  // tells an unstable test from a broken one; the run fails in both cases, so
  // the report with the trace of the first try is uploaded.
  retries: CI ? 1 : 0,
  failOnFlakyTests: CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: ORIGIN,
    actionTimeout: 45_000,
    navigationTimeout: 60_000,
    // Requests made by a service worker cannot be stubbed by the tests.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // The pretend shop, the API and the production build: run `npm run build` first.
  // A test sets the shop's behaviour with POST http://localhost:${E2E_SHOP_PORT}/__control.
  webServer: stack({
    web: WEB_PORT,
    api: API_PORT,
    shop: SHOP_PORT,
    // Two runs may go side by side from this folder, each on its own ports.
    site: ['preview', '--config', 'e2e/preview.config.js', '--host', '127.0.0.1',
      '--port', String(WEB_PORT), '--strictPort', '--bypass-lock'],
  }).map(({ command, args, cwd, env, url }) => ({
    command: [command, ...args].map((part) => JSON.stringify(part)).join(' '),
    cwd,
    env,
    url,
    timeout: 60_000,
    // Never test a server somebody else left running on the same port.
    reuseExistingServer: false,
  })),
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 720 } },
    },
    {
      // Safari's engine at iPhone size. Runs in CI.
      name: 'iphone',
      testIgnore: '**/api.spec.js',
      use: { ...phone, browserName: 'webkit' },
    },
    {
      // Same size and touch input, in Chromium, for machines where WebKit cannot
      // be installed. It checks the phone layout, it says nothing about Safari.
      name: 'iphone-chromium',
      testIgnore: '**/api.spec.js',
      use: { ...phone, browserName: 'chromium' },
    },
  ],
})
