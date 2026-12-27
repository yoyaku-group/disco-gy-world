// English and French letters come in a small font file; the rest of the font is
// asked for only by a page that shows a letter outside the Latin ranges.
import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path) => readFileSync(path, 'utf-8')
const faces = () => [...read('src/styles/base.css').matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1])
const srcOf = (rule) => rule.match(/url\('([^']+)'\)/)?.[1] ?? ''
const spanOf = (rule) => {
  const found = rule.match(/unicode-range:\s*([^;]+);/)
  if (!found) return null
  const codes = new Set()
  for (const part of found[1].split(',')) {
    const [from, to = from] = part.trim().replace(/^U\+/i, '').split('-')
    for (let c = parseInt(from, 16); c <= parseInt(to, 16); c += 1) codes.add(c)
  }
  return codes
}
const spaceGrotesk = () => faces().filter((rule) => rule.includes("'Space Grotesk'"))
const latin = () => spaceGrotesk().find((rule) => srcOf(rule).includes('SpaceGrotesk-Variable-latin.woff2'))
const rest = () => spaceGrotesk().find((rule) => srcOf(rule).includes('SpaceGrotesk-Variable-rest.woff2'))

describe('the font of the map', () => {
  it('serves English and French letters from the small file', () => {
    const rule = latin()
    expect(rule, 'Latin face in base.css').toBeTruthy()
    const codes = spanOf(rule)
    expect(codes, 'Latin face names its letters').toBeTruthy()
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 éèêëàâäçîïôöùûüÿœæÉÀÇÔ«»’“”—–…€') {
      expect(codes.has(ch.codePointAt(0)), ch).toBe(true)
    }
  })

  it('names the rest of the font in a second file by unicode-range', () => {
    const a = latin(); const b = rest()
    expect(a, 'Latin face').toBeTruthy()
    expect(b, 'rest face').toBeTruthy()
    const inLatin = spanOf(a); const inRest = spanOf(b)
    expect(inRest, 'rest face names its letters').toBeTruthy()
    for (const ch of 'ĄŁΔẞﬃ') expect(inRest.has(ch.codePointAt(0)), ch).toBe(true)
    for (const ch of 'Aé') expect(inRest.has(ch.codePointAt(0)), ch).toBe(false)
    for (const code of inLatin) expect(inRest.has(code), `U+${code.toString(16)}`).toBe(false)
    expect(spaceGrotesk().filter((rule) => srcOf(rule).includes('SpaceGrotesk-Variable.woff2'))).toEqual([])
  })

  it('preloads the small file, never the full one', () => {
    const config = read('vite.config.js')
    expect(config).toContain("href: '/fonts/SpaceGrotesk-Variable-latin.woff2'")
    expect(config).not.toContain("href: '/fonts/SpaceGrotesk-Variable.woff2'")
  })

  it('does not keep the rest file ahead of time, and keeps it once a page has used it', () => {
    const config = read('vite.config.js')
    const ignored = config.match(/globIgnores:\s*\[([^\]]*)\]/)?.[1] ?? ''
    expect(ignored).toContain("'fonts/SpaceGrotesk-Variable-rest.woff2'")
    expect(ignored).not.toContain("'fonts/SpaceGrotesk-Variable-latin.woff2'")
    expect(config).toMatch(/pathname === '\/fonts\/SpaceGrotesk-Variable-rest\.woff2'[\s\S]{0,200}?handler: 'CacheFirst'/)
  })

  it('ships the two files, the small one about half the full font', () => {
    const path = (name) => `public/fonts/SpaceGrotesk-Variable${name ? `-${name}` : ''}.woff2`
    const full = statSync(path()).size
    const small = statSync(path('latin')).size
    const other = statSync(path('rest')).size
    expect(small).toBeLessThan(full * 0.6)
    expect(other).toBeLessThan(full)
    for (const name of ['latin', 'rest']) expect(readFileSync(path(name)).subarray(0, 4).toString(), name).toBe('wOF2')
  })
})
