import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4173)
const API_PORT = Number(process.env.E2E_API_PORT || 8787)
const PYTHON = process.env.E2E_PYTHON || 'python3'
const CI = !!process.env.CI

const phone = devices['iPhone 14 Pro']

// The app skips its welcome screen on "localhost" and "127.0.0.1" to help
// developers. "*.localhost" also resolves to this machine, but the app treats
// it like any public address, so the tests see what a real visitor sees and no
// product code has to know about them.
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
  webServer: [
    {
      command: `cd ../.. && ${PYTHON} -m uvicorn packages.api.main:app --host 127.0.0.1 --port ${API_PORT}`,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      timeout: 60_000,
      // Never test a server somebody else left running on the same port.
      reuseExistingServer: false,
    },
    {
      // Serves the production build: run `npm run build` first.
      command: `npx vite preview --config e2e/preview.config.js --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { E2E_API_PORT: String(API_PORT) },
    },
  ],
  projects: [
    {
      name: 'chromium',
      testIgnore: '**/phone.spec.js',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 720 } },
    },
    {
      // Safari's engine at iPhone size. Runs in CI.
      name: 'iphone',
      testIgnore: ['**/api.spec.js', '**/keyboard.spec.js', '**/desktop.spec.js'],
      use: { ...phone, browserName: 'webkit' },
    },
    {
      // Same size and touch input, in Chromium, for machines where WebKit cannot
      // be installed. It checks the phone layout, it says nothing about Safari.
      name: 'iphone-chromium',
      testIgnore: ['**/api.spec.js', '**/keyboard.spec.js', '**/desktop.spec.js'],
      use: { ...phone, browserName: 'chromium' },
    },
  ],
})
