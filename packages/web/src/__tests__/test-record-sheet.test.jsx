import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import RecordSheet from '../shop/RecordSheet'
import useStore from '../stores/useStore'
import { details, map, record } from './fixtures'

it('names the hills of a record before the other styles that the shop gives it', () => {
  const [first, second] = map.genres
  useStore.setState({ map, details })
  const sold = record(1, { format: '12”', genres: [second.slug, first.slug], styles: ['Abstract', 'Ambient', 'Dub', second.name] })
  render(<RecordSheet record={sold} stop={{ kind: 'genre', id: second.slug, skus: [], tracks: [] }} dock={null} />)
  expect(document.querySelector('.meta')).toHaveTextContent(`ZZT001 · 12” · ${second.name}, ${first.name}, Abstract`)
})
