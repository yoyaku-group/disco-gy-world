// Which record stands in front when a place opens, and which picture of it. Read by the
// screens and by first.js, which asks for that picture before the app has arrived.

/** The first record that can be heard stands in front. */
export function heardFirst(records) {
  const i = records.findIndex((r) => r.has_audio)
  return i > 0 ? [records[i], ...records.slice(0, i), ...records.slice(i + 1)] : records
}

/** The large picture in the row of a place, the small one everywhere else. */
export const pictureOf = (record, large) => (large && record.image?.large) || record.image?.thumb
