// The choices of the filters: one with fewer than ENOUGH records in the year is not there, and each
// one counts what the others leave.
import { ENOUGH } from './records'

/** What is left of the choices in this year, from /api/v1/facets. While it loads, they stand. */
export function narrow(facets, { country, format, sound }) {
  const rows = facets?.counts
  if (!rows) return { country, format, countries: [], formats: [], total: null }
  const add = (at, keep) => {
    const sums = {}
    for (const row of rows) if (row[at] && keep(row)) sums[row[at]] = (sums[row[at]] ?? 0) + row[sound ? 3 : 2]
    return Object.entries(sums).filter(([, n]) => n >= ENOUGH).sort((a, b) => b[1] - a[1])
  }
  const has = (list, name) => list.some(([other]) => other === name)
  const country_ = has(add(0, () => true), country) ? country : ''
  const formats = add(1, (row) => !country_ || row[0] === country_)
  const format_ = has(formats, format) ? format : ''
  const countries = add(0, (row) => !format_ || row[1] === format_)
  const total = rows.filter((row) => (!country_ || row[0] === country_) && (!format_ || row[1] === format_))
    .reduce((sum, row) => sum + row[sound ? 3 : 2], 0)
  return { country: country_, format: format_, countries, formats, total, available: facets.available }
}
