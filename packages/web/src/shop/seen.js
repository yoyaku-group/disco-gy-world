// The records that have arrived during this visit, so that a list
// opened as a row does not ask for them again, and so that an id of the shop can be
// turned into its reference.
const bySku = new Map()
const skus = new Map()
const after = new Map()
// The rows of the last places opened in this visit, in memory only and bounded:
// a place opened again while the network is gone keeps the records it had.
const rows = new Map()
const ROWS = 24

export function seen(records) {
  for (const record of records) {
    if (record.id !== undefined) skus.set(record.id, record.sku)
    // A basket line holds less than a record: it never replaces one.
    if (record.genres) bySku.set(record.sku, record)
  }
}

export const recordOf = (sku) => bySku.get(sku) ?? null
export const skuOf = (id) => skus.get(id) ?? null

/** The last row a place had: { records, total, next }. */
export function rememberRow(key, row) {
  if (!key || !row || !row.records?.length) return row
  rows.delete(key)
  rows.set(key, row)
  if (rows.size > ROWS) rows.delete(rows.keys().next().value)
  return row
}
export const rowOf = (key) => rows.get(key) ?? null

/** A page of an ordered list has arrived: where the list goes on after its last record. */
export function endsWith(sort, { items, total, next }) {
  if (sort && items.length) after.set(`${sort} ${items[items.length - 1].sku}`, { total, next })
}
/** { total, next } of the list in this order after this record, or null. */
export const goesOnAfter = (sort, sku) => after.get(`${sort} ${sku}`) ?? null
export const forgetSeen = () => { bySku.clear(); skus.clear(); after.clear(); rows.clear() }
