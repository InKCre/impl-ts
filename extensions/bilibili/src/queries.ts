import { Block, Relation } from '@inkcre/core'
import { MembershipSchema, resolverTypes, type Membership } from './schema.ts'

export const favoriteSchema = 'extensions.bilibili.favorite.v1'
const favoritePattern = `"schema"[[:space:]]*:[[:space:]]*"${favoriteSchema.replace(/\./g, '[.]')}"`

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

export async function links(
  ids: number[],
  role: 'owns' | 'author' | 'item' | 'contains' | 'favorites',
  incoming = false,
  offset = 0,
  limit = Infinity
) {
  if (!ids.length) return []
  const data = await rows(
    (start, end) => {
      const query = Relation.dbApi
        .from()
        .select('*', { count: 'exact' })
        .in(incoming ? 'to_' : 'from_', ids)
        .order('id', { ascending: true })
        .range(start, end)
      if (role === 'favorites') {
        const legacy = incoming ? 'item' : 'contains'
        return query.filter('content', 'match', `^${legacy}$|${favoritePattern}`).throwOnError()
      }
      return query.eq('content', role).throwOnError()
    },
    offset,
    limit
  )
  return data.map((row) => Relation.parse(row))
}

export type Favorite = {
  folder: number
  video: number
  membership: Membership
} & ({ relation: Relation } | { legacy: Block; ambiguous: boolean })

// An older writer can add a legacy path next to an existing direct relation.
// Suppress that path in the list even when it lies on a different page.
async function directPairs(entries: Favorite[], partial: boolean) {
  const direct = entries.filter((entry) => 'relation' in entry)
  if (!partial) return direct.map((entry) => entry.relation)
  const legacy = entries.filter((entry) => 'legacy' in entry)
  return rows((start, end) =>
    Relation.dbApi
      .from()
      .select('from_,to_', { count: 'exact' })
      .in('from_', [...new Set(legacy.map((entry) => entry.folder))])
      .in('to_', [...new Set(legacy.map((entry) => entry.video))])
      .filter('content', 'match', favoritePattern)
      .order('id', { ascending: true })
      .range(start, end)
      .throwOnError()
  )
}

export async function favorites(
  edges: Relation[],
  { incoming, partial, folder }: { incoming: boolean; partial: boolean; folder?: number }
): Promise<Favorite[]> {
  const legacyRole = incoming ? 'item' : 'contains'
  const legacyIds = edges
    .filter((edge) => edge.content === legacyRole)
    .map((edge) => (incoming ? edge.from_ : edge.to_))
  const [members, folders, videos] = await Promise.all([
    blocks(legacyIds),
    links(legacyIds, 'contains', true),
    links(legacyIds, 'item'),
  ])
  const result: Favorite[] = []
  for (const edge of edges) {
    if (edge.content !== legacyRole) {
      if (folder !== undefined && edge.from_ !== folder) continue
      const { schema, ...value } = JSON.parse(edge.content)
      if (schema === favoriteSchema)
        result.push({
          folder: edge.from_,
          video: edge.to_,
          membership: MembershipSchema.parse(value),
          relation: edge,
        })
      continue
    }
    const id = incoming ? edge.from_ : edge.to_
    const legacy = members.find((block) => block.id === id)
    if (legacy?.resolver !== resolverTypes.membership) continue
    const parents = folders.filter((link) => link.to_ === id)
    const children = videos.filter((link) => link.from_ === id)
    if (folder !== undefined) {
      if (!parents.some((link) => link.from_ === folder)) continue
      if (legacy.storage !== null) throw new Error('不能覆盖外部存储中的收藏条目。')
    }
    const content = await legacy.getHydratedContent()
    if (typeof content !== 'string') throw new Error('B 站收藏条目应为文本记录。')
    const membership = MembershipSchema.parse(JSON.parse(content))
    for (const link of incoming ? parents : children) {
      result.push({
        folder: incoming ? link.from_ : edge.from_,
        video: incoming ? edge.to_ : link.to_,
        membership,
        legacy,
        ambiguous: parents.length !== 1 || children.length !== 1,
      })
    }
  }
  if (!result.some((entry) => 'legacy' in entry)) return result
  const direct = await directPairs(result, partial)
  return result.filter(
    (entry) =>
      'relation' in entry ||
      !direct.some((edge) => edge.from_ === entry.folder && edge.to_ === entry.video)
  )
}
