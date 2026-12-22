export function createGraphRecallScript(query: string): string {
  // JSON's double-quoted string escapes are also valid in a Python string literal.
  const literal = JSON.stringify(query)
  return `(lexical(${literal}, limit=20) | semantic(${literal}, limit=20)).top(5).propagate(depth=2)`
}
