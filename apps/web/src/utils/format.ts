export function formatTypeId(id: string): string {
  const last = id.split('.').pop()
  if (!last) return id
  return last.replace(/^v\d+$/, '')
}
