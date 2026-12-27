// Which record stands in front when a place opens, and which picture of it. Read by the
// screens and by first.js, which asks for that picture before the app has arrived.

/** The records of a genre come this many at a time. */
export const STOP_PAGE = 20

/**
 * In each page the records that can be heard come first, each kind in its order: the
 * newest ones may arrive together from one supplier, and none of them with an excerpt.
 */
export function heardFirst(records) {
  const row = []
  for (let i = 0; i < records.length; i += STOP_PAGE) {
    const page = records.slice(i, i + STOP_PAGE)
    row.push(...page.filter((r) => r.has_audio), ...page.filter((r) => !r.has_audio))
  }
  return row
}

/** The large picture in the row of a place, the small one everywhere else. */
export const pictureOf = (record, large) => (large && record.image?.large) || record.image?.thumb
