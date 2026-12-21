export function createGraphRecallScript(query: string): string {
  // JSON's double-quoted string escapes are also valid in a Python string literal.
  const literal = JSON.stringify(query)
  return `(lexical(${literal}) | semantic(${literal})).top(5).propagate(depth=2)`
}
