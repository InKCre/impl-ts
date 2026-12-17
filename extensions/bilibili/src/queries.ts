import { Block, Relation } from '@inkcre/core'
import { favoriteType } from './schema.ts'

const favoritePattern = `"schema"[[:space:]]*:[[:space:]]*"${favoriteType.replace(/\./g, '[.]')}"`

// PostgREST may cap a page below the requested range.
export async function rows<T>(
  read: (start: number, end: number) => PromiseLike<{ data: T[]; count: number | null }>,
  offset = 0,
  limit = Infinity
): Promise<T[]> {
  const result: T[] = []
  while (result.length < limit) {
    const start = offset + result.length
    const size = Math.min(200, limit - result.length)
    const { data, count } = await read(start, start + size - 1)
    result.push(...data)
    if (!data.length || (count === null ? data.length < size : offset + result.length >= count))
      break
  }
  return result
}

export async function blocks(ids: number[]) {
  if (!ids.length) return []
  const data = await rows((start, end) =>
    Block.dbApi
      .from()
      .select('*', { count: 'exact' })
      .in('id', [...new Set(ids)])
      .order('id', { ascending: true })
      .range(start, end)
      .throwOnError()
  )
  return data.map((row) => Block.parse(row))
}

export function linkQuery(relation: 'owns' | 'author' | 'favorites') {
  const query = Relation.dbApi
    .from()
    .select('*', { count: 'exact' })
    .order('id', { ascending: true })
  return relation === 'favorites'
    ? query.filter('content', 'match', favoritePattern)
    : query.eq('content', relation)
}
