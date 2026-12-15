import { Block, Relation } from '@inkcre/core'
import type { BookmarkExport } from './bookmark-export'
import { ArchiveMediaResolver, ArchivePostResolver, ArchiveUserResolver } from './resolver'
import {
  IdSchema,
  referenceSchema as schema,
  PostReferenceSchema,
  PostSchema,
  type Id,
  type PostReference,
} from './schema'

// Keep an old root's identity on reimport, even when this distribution cannot render it.
const legacyPost = 'extensions.twitter.tweet.v1'
const resolvers = {
  posts: ArchivePostResolver.type,
  users: ArchiveUserResolver.type,
  media: ArchiveMediaResolver.type,
}
const importedKinds = ['posts', 'media'] as const
const kinds = [...importedKinds, 'users'] as const
const batchSize = 100
const pageSize = 200
const storedPostSchema = PostSchema.loose()

type Kind = keyof typeof resolvers
type NativeRecord = Record<string, unknown> & { id: Id }
type Root = { id: number; resolver: string; updated_at: string | null; record: NativeRecord }
type Reference = { kind: Kind; id: Id; content: PostReference }

function byKind<T>(create: () => T) {
  return { posts: create(), users: create(), media: create() }
}

function* batches<T>(values: readonly T[]) {
  for (let start = 0; start < values.length; start += batchSize) {
    yield values.slice(start, start + batchSize)
  }
}

async function* pages<Row extends { id: number }>(
  read: (after: number) => PromiseLike<{ data: Row[] }>
) {
  let after = 0
  while (true) {
    const { data } = await read(after)
    yield data
    if (data.length < pageSize) return
    after = data[data.length - 1]!.id
  }
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function readRecord(content: string, legacy: boolean): NativeRecord | undefined {
  const json = legacy ? content.replace(/("id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"') : content
  const value = readJson(json)
  if (value && typeof value === 'object' && 'id' in value) {
    const id = IdSchema.safeParse(value.id).data
    if (id) return { ...value, id }
  }
}

async function findRoots(kind: Kind, ids: Id[], roots: Map<Id, Root>) {
  const types = kind === 'posts' ? [resolvers.posts, legacyPost] : [resolvers[kind]]
  for (const group of batches(ids)) {
    const wanted = new Set(group)
    const pattern = `[{,][[:space:]]*"id"[[:space:]]*:[[:space:]]*"?(${group.join('|')})"?[[:space:]]*[,}]`
    const query = (after: number) =>
      Block.dbApi
        .from()
        .select('id,resolver,content,updated_at')
        .in('resolver', types)
        .is('storage', null)
        .filter('content', 'match', pattern)
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(pageSize)
        .throwOnError()
    for await (const rows of pages(query)) {
      for (const row of rows) {
        const legacy = row.resolver === legacyPost
        const record = readRecord(row.content, legacy)
        if (!record || !wanted.has(record.id)) continue
        const previous = roots.get(record.id)
        if (!previous || (!legacy && previous.resolver === legacyPost)) {
          roots.set(record.id, { ...row, record })
        }
      }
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
    const query = (after: number) =>
      Relation.dbApi
        .from()
        .select('id,from_,to_,content')
        .in('from_', group)
        .like('content', `%${schema}%`)
        .gt('id', after)
        .order('id', { ascending: true })
        .limit(pageSize)
        .throwOnError()
    for await (const rows of pages(query)) {
      for (const row of rows) {
        if (row.from_ === null || row.to_ === null) continue
        const ref = PostReferenceSchema.safeParse(readJson(row.content)).data
        if (ref) desired.delete(referenceKey(row.from_, row.to_, ref))
      }
    }
  }
  for (const group of batches([...desired.values()])) {
    await Relation.dbApi.insert(group).throwOnError()
  }
}

export async function importBookmarkBatch(
  batch: Pick<BookmarkExport, 'posts' | 'media'>
): Promise<void> {
  const records = byKind(() => new Map<Id, NativeRecord>())
  const roots = byKind(() => new Map<Id, Root>())
  for (const kind of importedKinds) {
    for (const record of batch[kind]) {
      const known = Object.fromEntries(
        Object.entries(record).filter(([, value]) => value !== undefined)
      )
      records[kind].set(record.id, { ...records[kind].get(record.id), ...known, id: record.id })
    }
  }

  const pendingLookups = byKind(() => new Set<Id>())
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
      if (!root || root.resolver === legacyPost) continue
      const record = supplement(root.record, incoming)
      records[kind].set(id, record)
      if (record !== root.record) updates.push({ root, content: JSON.stringify(record) })
    }
  }

  const posts = new Map(Array.from(records.posts, ([id, post]) => [id, references(post)] as const))
  const retained = byKind(() => new Set<Id>())
  for (const refs of posts.values()) {
    for (const { kind, id } of refs) {
      if (records[kind].has(id)) continue
      if (!pendingLookups[kind].has(id)) retained[kind].add(id)
      if (kind !== 'users') records[kind].set(id, { id })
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
      const { data: rows } = await Block.dbApi
        .insert(
          group.map((record) => ({
            resolver: resolvers[kind],
            storage: null,
            content: JSON.stringify(record),
          }))
        )
        .select('id,resolver,content,updated_at')
        .throwOnError()
      for (const row of rows) {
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
