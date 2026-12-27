// Everything the site needs, with no real shop: the pretend yoyaku.io, the API and the
// site. `npm run dev:all` and the browser tests start the same three.
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

const WEB = resolve(import.meta.dirname, '..')
const ROOT = resolve(WEB, '../..')
/**
 * The three servers as [{ name, command, args, cwd, env, url }], `url` answering once
 * the server is ready. `site` holds the arguments of vite for the web server.
 */
export function stack({ web, api, shop, python = process.env.E2E_PYTHON || 'python3', site }) {
  // Emptied by the API as it starts. One folder per API port: Playwright reads its
  // configuration several times, so nothing is created or removed here.
  const data = join(tmpdir(), `world-stack-${api}`)
  // The map of public/data. MAP_DIR names another one, as the browser tests do.
  const map = process.env.MAP_DIR || ''
  return [
    {
      name: 'shop',
      command: python,
      args: ['-m', 'packages.api.tests.fake_shop', '--port', String(shop)],
      cwd: ROOT,
      env: {},
      url: `http://127.0.0.1:${shop}/__control`,
    },
    {
      name: 'api',
      command: python,
      args: [join(WEB, 'scripts/dev_api.py'), String(api)],
      cwd: ROOT,
      env: {
        MAP_DIR: map,
        // "localhost": the browser tests let this host through.
        SHOP_BASE_URL: `http://localhost:${shop}`,
        SHOP_MODE: process.env.SHOP_MODE || 'on',
        SHOP_READ_EVERY: process.env.SHOP_READ_EVERY || '2',
        SHOP_LIVE_MEMORY: process.env.SHOP_LIVE_MEMORY || '0',
        SHOP_CALLS_PER_SECOND: '100', // the pretend shop takes them all
        SHOP_AUDIO_HOSTS: 'shop-audio.invalid',
        SHOP_SNAPSHOT: join(data, 'catalogue.json'),
        PULSE_DB: join(data, 'pulse.db'),
        STACK_DIR: data,
        DISCOGS_SIGN_IN: 'off',
      },
      url: `http://127.0.0.1:${api}/api/health`,
    },
    {
      name: 'site',
      command: process.execPath,
      args: [join(WEB, 'node_modules/vite/bin/vite.js'), ...site],
      cwd: WEB,
      env: { MAP_DIR: map, E2E_API_PORT: String(api) },
      url: `http://127.0.0.1:${web}/`,
    },
  ]
}
