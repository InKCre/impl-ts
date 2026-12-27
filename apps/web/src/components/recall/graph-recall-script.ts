export function createGraphRecallScript(query: string): string {
  // JSON's double-quoted string escapes are also valid in a Python string literal.
  const literal = JSON.stringify(query)
  return `(lexical(${literal}, limit=20) | semantic(${literal}, limit=20)).top(5).propagate(depth=2)`
}

export type GraphPosition = { kind: 'graph'; seed: number; neighbor: number }
export const SEED_COUNT = 5
export const NEIGHBOR_COUNT = 20

/** One lookahead at both levels. Additional seed groups are explored on demand. */
export function createPagedGraphRecallScript(
  query: string,
  position: GraphPosition = { kind: 'graph', seed: 0, neighbor: 0 }
): string {
  const { seed, neighbor } = position
  if (![seed, neighbor].every((n) => Number.isSafeInteger(n) && n >= 0))
    throw new RangeError('Invalid graph recall position')
  return [
    `seeds = fetch(hybrid(${JSON.stringify(query)}, limit=${SEED_COUNT + 1}, offset=${seed}))`,
    `neighbors = fetch(hits(seeds[:${SEED_COUNT}]).propagate(depth=2, limit=${NEIGHBOR_COUNT + 1}, offset=${neighbor}))`,
    '{',
    `  "more_seeds": len(seeds) > ${SEED_COUNT},`,
    `  "more_neighbors": len(neighbors) > ${NEIGHBOR_COUNT},`,
    '  "items": [{"entity": h.entity, "label": h.title, "score": h.score, "reasons": h.reasons}',
    `            for h in neighbors[:${NEIGHBOR_COUNT}]],`,
    '}',
  ].join('\n')
}
