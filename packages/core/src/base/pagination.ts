/** Pick the boundary from raw rows, before timestamps or identifiers are projected. */
export function takePage<Row, Cursor>(
  rows: readonly Row[],
  size: number,
  key: (row: Row) => Cursor
) {
  const items = rows.slice(0, size)
  return { items, nextCursor: rows.length > size ? key(items[size - 1]!) : null }
}

/** Keyset predicate for (time DESC, id DESC). Callers validate both cursor values. */
export function olderThan(column: 'created_at' | 'timestamp', timestamp: string, id: number) {
  return `${column}.lt.${timestamp},and(${column}.eq.${timestamp},id.lt.${id})`
}
