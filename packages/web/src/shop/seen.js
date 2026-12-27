// The records that have arrived during this visit, so that a list
// opened as a row does not ask for them again, and so that an id of the shop can be
// turned into its reference.
const bySku = new Map()
const skus = new Map()
const after = new Map()
const rows = new Map()

export function seen(records) {
  for (const record of records) {
    if (record.id !== undefined) skus.set(record.id, record.sku)
    // A basket line holds less than a record: it never replaces one.
    if (record.genres) bySku.set(record.sku, record)
  }
}

export const recordOf = (sku) => bySku.get(sku) ?? null
export const skuOf = (id) => skus.get(id) ?? null

/** A page of the whole shop in one order has arrived: where the list goes on after its last record. */
export function endsWith({ genre, sort }, { items, total, next }) {
  if (sort && !genre && items.length) after.set(`${sort} ${items[items.length - 1].sku}`, { total, next })
}
/** { total, next } of the whole shop in this order after this record, or null. */
export const goesOnAfter = (sort, sku) => after.get(`${sort} ${sku}`) ?? null

/** The row of a place as it was last on the screen: it opens again with it, even without the network. */
export const keepRow = (key, row) => { rows.set(key, row) }
export const rowOf = (key) => rows.get(key) ?? null

export const forgetSeen = () => { bySku.clear(); skus.clear(); after.clear(); rows.clear() }
