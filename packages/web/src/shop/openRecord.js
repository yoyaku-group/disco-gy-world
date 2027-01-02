// Opening a record from a list: the list it came from becomes the
// row, without sound.
import useStore from '../stores/useStore'
import { t } from '../lib/words'
import { seen } from './seen'

/** What the list is called above the record that was opened from it. */
function titleOfList({ page, stop }) {
  if (page?.name === 'basket') return t('Your basket')
  if (page?.name === 'search') return t('Results for “{words}”', { words: page.q })
  if (page?.name === 'kept') return t('Kept records')
  if (page?.name === 'walk') return 'Your walk'
  if (page?.name === 'stock') return page.q === 'price_asc' ? t('Lowest price') : t('Newest')
  // "See all" of an artist, a label or a list keeps its name.
  return (page?.id === stop?.id && stop?.title) || 'List'
}

export function openRecord(record, list = [record]) {
  seen(list)
  const state = useStore.getState()
  // From "See all" of a place, the record opens on that place.
  const { page, map, cities } = state
  if (page?.name === 'place') {
    const kind = map?.genres.some((g) => g.slug === page.id) ? 'genre'
      : cities?.cities.some((c) => c.id === page.id) && 'city'
    if (kind) return state.open({ kind, id: page.id }, { sku: record.sku, push: true })
  }
  state.open(
    {
      kind: 'list', id: 'list', title: titleOfList(state), skus: list.map((r) => r.sku),
      // "Newest" and "Lowest price": the row goes on where the list does.
      ...(page?.name === 'stock' && { sort: page.q }),
    },
    { sku: record.sku, push: true },
  )
}

/** A record of a genre opens that hill, with the record in front. */
export function openInGenre(record, genre, list) {
  seen(list ?? [record])
  useStore.getState().open({ kind: 'genre', id: genre }, { sku: record.sku, push: true })
}
