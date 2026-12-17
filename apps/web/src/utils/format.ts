export function formatTypeId(id: string): string {
  const last = id.split('.').pop()
  if (!last) return id
  return last.replace(/^v\d+$/, '')
}

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
