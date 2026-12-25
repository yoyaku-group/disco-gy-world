import { test, expect } from '@playwright/test'

// The API as the browser reaches it: through the site's own /api address. The
// data comes from the files published with the site, so a list is never empty here.

test.describe('API behind the site', () => {
  test('health endpoint returns ok', async ({ request }) => {
    const response = await request.get('/api/health')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.status).toBe('ok')
    expect(json.genres).toBe(166)
  })

  test('genres endpoint returns 166 genres', async ({ request }) => {
    const response = await request.get('/api/genres')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.genres).toHaveLength(166)
  })

  test('genre by slug returns data', async ({ request }) => {
    // Use the exact slug from world.json (techno may have a different slug)
    const genresRes = await request.get('/api/genres')
    const genresData = await genresRes.json()
    const firstGenre = genresData.genres[0]
    const response = await request.get(`/api/genres/${firstGenre.slug}`)
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.name).toBe(firstGenre.name)
    expect(json.slug).toBe(firstGenre.slug)
  })

  test('genre by slug 404 for unknown', async ({ request }) => {
    const response = await request.get('/api/genres/not-a-genre-xyz')
    expect(response.status()).toBe(404)
  })

  test('search returns results for techno', async ({ request }) => {
    const response = await request.get('/api/search?q=techno')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.count).toBeGreaterThan(0)
  })

  test('search returns 400 without query', async ({ request }) => {
    const response = await request.get('/api/search')
    expect(response.status()).toBe(400)
  })

  test('unified search returns grouped results', async ({ request }) => {
    const response = await request.get('/api/search/unified?q=house&limit=5')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    for (const group of ['genres', 'artists', 'labels']) {
      expect(json[group].length, group).toBeGreaterThan(0)
      for (const { name } of json[group]) expect(name.toLowerCase()).toContain('house')
    }
  })

  test('releases endpoint returns paginated data', async ({ request }) => {
    const response = await request.get('/api/releases?limit=5')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.releases).toHaveLength(5)
    expect(json.total).toBeGreaterThan(5)
  })

  test('releases with style filter', async ({ request }) => {
    const response = await request.get('/api/releases?style=Techno&limit=3')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.releases).toHaveLength(3)
    for (const release of json.releases) expect(JSON.parse(release.styles)).toContain('Techno')
  })

  test('recommendations for release', async ({ request }) => {
    const response = await request.get('/api/recommendations/1')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.release.id).toBe(1)
    expect(json.release.title).toBeTruthy()
    // Computed offline for the full corpus: the published files have none (see test_api_e2e.py).
    expect(json.recommendations).toEqual([])
  })

  test('cities endpoint returns data', async ({ request }) => {
    const response = await request.get('/api/cities')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.count).toBeGreaterThan(0)
    expect(json.cities).toHaveLength(json.count)
  })

  test('shops endpoint returns data', async ({ request }) => {
    const response = await request.get('/api/shops')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.count).toBeGreaterThan(0)
    expect(json.shops).toHaveLength(json.count)
  })

  test('auth/me returns unauthenticated', async ({ request }) => {
    const response = await request.get('/api/auth/me')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.authenticated).toBe(false)
  })

  test('stats endpoint returns metadata', async ({ request }) => {
    const response = await request.get('/api/stats')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.genreCount).toBe(166)
    expect(json.scenes).toHaveLength(json.sceneCount)
    expect(json.biomes).toHaveLength(json.biomeCount)
  })

  test('paths/popular returns the paths people made', async ({ request }) => {
    const created = await request.post('/api/paths', {
      data: { title: 'E2E Popular Path', waypoints: [{ slug: 'techno' }] },
    })
    expect(created.ok()).toBeTruthy()
    const response = await request.get('/api/paths/popular')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.length).toBeGreaterThan(0)
    for (const path of json) expect(path.waypoints.length).toBeGreaterThan(0)
  })

  test('create and retrieve dig path', async ({ request }) => {
    const createResponse = await request.post('/api/paths', {
      data: {
        title: 'E2E Test Path',
        description: 'Created by Playwright',
        waypoints: [
          { slug: 'techno', note: 'Start here' },
          { slug: 'house', note: 'Then explore' },
        ],
      },
    })
    expect(createResponse.ok()).toBeTruthy()
    const created = await createResponse.json()
    expect(created.id).toBeDefined()
    expect(created.title).toBe('E2E Test Path')
    expect(created.waypoints).toHaveLength(2)

    const getResponse = await request.get(`/api/paths/${created.id}`)
    expect(getResponse.ok()).toBeTruthy()
    const retrieved = await getResponse.json()
    expect(retrieved.title).toBe('E2E Test Path')
    expect(retrieved.views).toBeGreaterThanOrEqual(1)
  })

  test('artist releases endpoint', async ({ request }) => {
    const response = await request.get('/api/artists/aphex/releases?limit=3')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.total).toBeGreaterThan(0)
    expect(json.releases.length).toBeGreaterThan(0)
    for (const { artist } of json.releases) expect(artist).toContain('Aphex')
  })

  test('label releases endpoint', async ({ request }) => {
    const response = await request.get('/api/labels/warp/releases?limit=3')
    expect(response.ok()).toBeTruthy()
    const json = await response.json()
    expect(json.total).toBeGreaterThan(0)
    expect(json.releases.length).toBeGreaterThan(0)
    for (const { label } of json.releases) expect(label).toContain('Warp')
  })
})
