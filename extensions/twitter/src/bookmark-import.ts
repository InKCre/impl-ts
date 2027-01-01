import { Block, Relation } from '@inkcre/core'
import type { BookmarkExport } from './bookmark-export'
import {
  ArchiveMediaResolver,
  ArchivePostResolver,
  ArchiveUserResolver,
  TweetResolver,
} from './resolver'
import { IdSchema, PostReferenceSchema, PostSchema, type Id, type PostReference } from './schema'

const resolvers = {
  posts: ArchivePostResolver.type,
  users: ArchiveUserResolver.type,
  media: ArchiveMediaResolver.type,
}
const kinds = ['posts', 'users', 'media'] as const
const importedKinds = ['posts', 'media'] as const
const referenceSchema = 'extensions.twitter.reference.v1'
const batchSize = 100
const pageSize = 200
const storedPostSchema = PostSchema.loose()

type Kind = keyof typeof resolvers
type NativeRecord = Record<string, unknown> & { id: Id }
type Root = { id: number; resolver: string; updated_at: string | null; record: NativeRecord }
type Reference = { kind: Kind; id: Id; content: PostReference }

function* batches<T>(values: readonly T[]) {
  for (let start = 0; start < values.length; start += batchSize) {
    yield values.slice(start, start + batchSize)
  }
}

function readRecord(content: string, legacy: boolean): NativeRecord | undefined {
  try {
    const json = legacy ? content.replace(/("id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"') : content
    const value: unknown = JSON.parse(json)
    if (value && typeof value === 'object' && 'id' in value) {
      const id = IdSchema.safeParse(value.id).data
      if (id) return { ...value, id }
    }
  } catch {}
}

async function findRoots(kind: Kind, ids: Id[], roots: Map<Id, Root>) {
  const types = kind === 'posts' ? [resolvers.posts, TweetResolver.type] : [resolvers[kind]]
  for (const group of batches(ids)) {
    const wanted = new Set(group)
    const pattern = `[{,][[:space:]]*"id"[[:space:]]*:[[:space:]]*"?(${group.join('|')})"?[[:space:]]*[,}]`
    let after = 0
    while (true) {
      const { data } = await Block.dbApi
        .from()
        .select('id,resolver,content,updated_at')
        .in('resolver', types)
        .is('storage', null)
        .filter('content', 'match', pattern)
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(pageSize)
        .throwOnError()
      const rows = data ?? []
      for (const row of rows) {
        const legacy = row.resolver === TweetResolver.type
        const record = readRecord(row.content, legacy)
        if (!record || !wanted.has(record.id)) continue
        const previous = roots.get(record.id)
        if (!previous || (!legacy && previous.resolver === TweetResolver.type)) {
          roots.set(record.id, { ...row, record })
        }
      }
      if (rows.length < pageSize) break
      after = rows[rows.length - 1]!.id
    }
  }
}

function supplement(previous: NativeRecord, incoming: NativeRecord): NativeRecord {
  const hasCounts = previous.counts !== undefined || previous.countsObservedAt !== undefined
  const additions = Object.entries(incoming).filter(([key, value]) => {
    if (hasCounts && (key === 'counts' || key === 'countsObservedAt')) return false
    return value !== undefined && previous[key] === undefined
  })
  return additions.length ? { ...previous, ...Object.fromEntries(additions) } : previous
}

function references(record: NativeRecord): Reference[] {
  const post = storedPostSchema.safeParse(record).data
  if (!post) return []
  const schema = referenceSchema
  const links: Reference[] = [
    { kind: 'users', id: post.authorId, content: { schema, type: 'author' } },
  ]
  const media = new Set(post.mediaIds)
  if (post.article?.coverMediaId) media.add(post.article.coverMediaId)
  for (const id of post.article?.mediaIds ?? []) media.add(id)
  for (const [position, id] of [...media].entries()) {
    links.push({ kind: 'media', id, content: { schema, type: 'media', position } })
  }
  if (post.replyTo)
    links.push({ kind: 'posts', id: post.replyTo.postId, content: { schema, type: 'reply' } })
  if (post.quote)
    links.push({ kind: 'posts', id: post.quote.postId, content: { schema, type: 'quote' } })
  if (post.repostOf)
    links.push({ kind: 'posts', id: post.repostOf, content: { schema, type: 'repost' } })
  return links
}

function referenceKey(from: number, to: number, ref: PostReference): string {
  return JSON.stringify([from, to, ref.type, ref.type === 'media' ? ref.position : null])
}

function readReference(content: string): PostReference | undefined {
  try {
    return PostReferenceSchema.safeParse(JSON.parse(content)).data
  } catch {
    return undefined
  }
}

async function addReferences(posts: Map<Id, Reference[]>, roots: Record<Kind, Map<Id, Root>>) {
  const desired = new Map<string, { from_: number; to_: number; content: string }>()
  const fromIds = new Set<number>()
  for (const [post, refs] of posts) {
    const from = roots.posts.get(post)!.id
    for (const { kind, id, content } of refs) {
      if (kind === 'users' && !roots.users.has(id)) continue
      const to = roots[kind].get(id)!.id
      desired.set(referenceKey(from, to, content), {
        from_: from,
        to_: to,
        content: JSON.stringify(content, ['position', 'schema', 'type']),
      })
      fromIds.add(from)
    }
  }

  for (const group of batches([...fromIds])) {
    let after = 0
    while (true) {
      const { data } = await Relation.dbApi
        .from()
        .select('id,from_,to_,content')
        .in('from_', group)
        .like('content', `%${referenceSchema}%`)
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(pageSize)
        .throwOnError()
      const rows = data ?? []
      for (const row of rows) {
        if (row.from_ === null || row.to_ === null) continue
        const ref = readReference(row.content)
        if (ref) desired.delete(referenceKey(row.from_, row.to_, ref))
      }
      if (rows.length < pageSize) break
      after = rows[rows.length - 1]!.id
    }
  }
  for (const group of batches([...desired.values()])) {
    await Relation.dbApi.insert(group).throwOnError()
  }
}

export async function importBookmarkBatch(
  batch: Pick<BookmarkExport, 'posts' | 'media'>
): Promise<void> {
  const records: Record<Kind, Map<Id, NativeRecord>> = {
    posts: new Map(),
    users: new Map(),
    media: new Map(),
  }
  const roots: Record<Kind, Map<Id, Root>> = {
    posts: new Map(),
    users: new Map(),
    media: new Map(),
  }
  for (const kind of importedKinds) {
    for (const record of batch[kind]) {
      const known = Object.fromEntries(
        Object.entries(record).filter(([, value]) => value !== undefined)
      )
      records[kind].set(record.id, { ...records[kind].get(record.id), ...known, id: record.id })
    }
  }

  const postIds = [...records.posts.keys()]
  const pendingLookups = { posts: new Set<Id>(), users: new Set<Id>(), media: new Set<Id>() }
  for (const post of records.posts.values()) {
    for (const { kind, id } of references(post)) pendingLookups[kind].add(id)
  }
  await Promise.all(
    kinds.map((kind) => {
      const ids = new Set([...records[kind].keys(), ...pendingLookups[kind]])
      return findRoots(kind, [...ids], roots[kind])
    })
  )

  const updates: { root: Root; content: string }[] = []
  for (const kind of importedKinds) {
    for (const [id, incoming] of records[kind]) {
      const root = roots[kind].get(id)
      if (!root || root.resolver === TweetResolver.type) continue
      const record = supplement(root.record, incoming)
      records[kind].set(id, record)
      if (record !== root.record) updates.push({ root, content: JSON.stringify(record) })
    }
  }

  const posts = new Map<Id, Reference[]>()
  const retained = { posts: new Set<Id>(), users: new Set<Id>(), media: new Set<Id>() }
  for (const id of postIds) {
    const refs = references(records.posts.get(id)!)
    posts.set(id, refs)
    for (const ref of refs) {
      if (!pendingLookups[ref.kind].has(ref.id) && !records[ref.kind].has(ref.id)) {
        retained[ref.kind].add(ref.id)
      }
      if (ref.kind !== 'users' && !records[ref.kind].has(ref.id)) {
        records[ref.kind].set(ref.id, { id: ref.id })
      }
    }
  }
  await Promise.all(kinds.map((kind) => findRoots(kind, [...retained[kind]], roots[kind])))

  for (const { root, content } of updates) {
    const update = Block.dbApi.update({ content }).eq('id', root.id)
    const unchanged =
      root.updated_at === null
        ? update.is('updated_at', null)
        : update.eq('updated_at', root.updated_at)
    await unchanged.select('id').single().throwOnError()
  }
  for (const kind of importedKinds) {
    const missing = [...records[kind].values()].filter((record) => !roots[kind].has(record.id))
    for (const group of batches(missing)) {
      const { data } = await Block.dbApi
        .insert(
          group.map((record) => ({
            resolver: resolvers[kind],
            storage: null,
            content: JSON.stringify(record),
          }))
        )
        .select('id,resolver,content,updated_at')
        .throwOnError()
      for (const row of data ?? []) {
        const record = readRecord(row.content, false)
        if (record) roots[kind].set(record.id, { ...row, record })
      }
      if (group.some(({ id }) => !roots[kind].has(id))) {
        throw new Error('The database did not return all imported Twitter records.')
      }
    }
  }
  await addReferences(posts, roots)
}

// Finish only after every post batch is confirmed. A failed response can be retried
// against the same file without re-creating the actor, history or ordered evidence.
export async function saveBookmarkList(
  actorId: Id,
  bookmarkIds: Id[],
  completeAt?: string
): Promise<void> {
  const users = new Map<Id, Root>()
  const posts = new Map<Id, Root>()
  IdSchema.parse(actorId)
  if (bookmarkIds.length === 0 || new Set(bookmarkIds).size !== bookmarkIds.length)
    throw new Error('Expected distinct bookmark IDs')
  for (const id of bookmarkIds) IdSchema.parse(id)
  const capture = completeAt
    ? { kind: 'complete', postIds: bookmarkIds, observedAt: new Date(completeAt).toISOString() }
    : { kind: 'history', postIds: bookmarkIds }
  const content = 'extensions.twitter.bookmarks.v1:' + JSON.stringify(capture)

  await findRoots('posts', bookmarkIds, posts)
  if (posts.size !== bookmarkIds.length) throw new Error('Some bookmark posts are missing')
  await findRoots('users', [actorId], users)
  let actor = users.get(actorId)?.id
  if (actor === undefined) {
    const { data } = await Block.dbApi
      .insert([
        { resolver: resolvers.users, storage: null, content: JSON.stringify({ id: actorId }) },
      ])
      .select('id')
      .single()
      .throwOnError()
    actor = data!.id
  }
  const missing = new Set([...posts.values()].map((root) => root.id))
  let after = 0
  let recorded = false
  while (true) {
    const { data } = await Relation.dbApi
      .from()
      .select('id,to_,content')
      .eq('from_', actor)
      .or('content.eq.bookmarks,to_.eq.' + actor)
      .gt('id', after)
      .order('id', { ascending: true })
      .limit(pageSize)
      .throwOnError()
    const rows: { id: number; to_: number | null; content: string }[] = data ?? []
    for (const row of rows) {
      if (row.to_ === actor && row.content === content) recorded = true
      if (row.to_ !== null && row.content === 'bookmarks') missing.delete(row.to_)
    }
    if (rows.length < pageSize) break
    after = rows[rows.length - 1]!.id
  }
  const edges = [...missing].map((to_) => ({ from_: actor, to_, content: 'bookmarks' }))
  if (!recorded) edges.push({ from_: actor, to_: actor, content })
  if (edges.length) await Relation.dbApi.insert(edges).throwOnError()
}
