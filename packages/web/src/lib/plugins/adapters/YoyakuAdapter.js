import { RecordStoreAdapter } from '../RecordStoreAdapter'

/**
 * YOYAKU reference adapter — example integration for a real record store.
 */
export class YoyakuAdapter extends RecordStoreAdapter {
  get id() { return 'yoyaku' }
  get name() { return 'YOYAKU' }
  get url() { return 'https://example-store.com' }
  get description() { return 'Independent record store in Paris — techno, house, electro, ambient' }

  async search(query) {
    const url = `https://example-store.com/?s=${encodeURIComponent(query)}&post_type=product`
    return [{ title: query, artist: '', price: null, currency: 'EUR', url, format: 'Vinyl', inStock: true }]
  }

  async getRelease(storeId) {
    return { url: `https://example-store.com/product/${storeId}` }
  }

  async checkAvailability(release) {
    const q = `${release.artist || ''} ${release.title || ''}`.trim()
    return {
      available: true,
      url: `https://example-store.com/?s=${encodeURIComponent(q)}&post_type=product`,
      price: null,
    }
  }

  async getFeatured() {
    return []
  }

  getLocations() {
    return [{
      name: 'YOYAKU',
      lat: 48.87,
      lng: 2.35,
      address: 'Paris, France',
      city: 'Paris',
      country: 'FR',
    }]
  }
}
