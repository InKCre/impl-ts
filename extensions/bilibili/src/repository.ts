import { Block, Relation, Source } from '@inkcre/core'
import { resolverTypes } from './schema.ts'
import { nativeKey, type favoriteGraph } from './graph.ts'
import type { Progress } from './progress.ts'

type StoredBlock = Pick<Block, 'id' | 'content' | 'resolver' | 'storage'>

function objectContent(content: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(content)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

async function* pages<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[]; count: number | null }>
) {
  const size = 1000
  let offset = 0
  while (true) {
    const { data, count } = await read(offset, offset + size - 1)
    if (!data.length) return
    yield data
    offset += data.length
    if (count === null ? data.length < size : offset >= count) return
  }
}

export class BilibiliRepository {
  private loaded = false
  private readonly records = new Map<string, StoredBlock>()
  private readonly blocks = new Map<number, StoredBlock>()
  private readonly memberships = new Map<number, Map<number, StoredBlock>>()

  private async load() {
    if (this.loaded) return
    const query = (from: number, to: number) =>
      Block.dbApi
        .from()
        .select('*', { count: 'exact' })
        .in('resolver', Object.values(resolverTypes))
        .is('storage', null)
        .order('id', { ascending: true })
        .range(from, to)
        .throwOnError()
    for await (const rows of pages(query)) {
      for (const row of rows) {
        this.blocks.set(row.id, row)
        const content = objectContent(row.content)
        const key = content && nativeKey(row.resolver, content)
        if (key && !this.records.has(key)) this.records.set(key, row)
      }
    }
    this.loaded = true
  }

  private async saveContent(
    previous: StoredBlock | undefined,
    resolver: string,
    patch: Record<string, unknown>
  ) {
    const original = previous ? objectContent(previous.content) : null
    const content = JSON.stringify({ ...original, ...patch })
    if (previous && JSON.stringify(original) === content) return previous
    const query = previous
      ? Block.dbApi.update({ content }).eq('id', previous.id)
      : Block.dbApi.insert({ resolver, storage: null, content })
    const result = await query.select().single().throwOnError()
    return result.data
  }

  private async folderMemberships(folder: number): Promise<Map<number, StoredBlock>> {
    const cached = this.memberships.get(folder)
    if (cached) return cached
    const found = new Map<number, StoredBlock>()
    const query = (from: number, to: number) =>
      Relation.dbApi
        .from()
        .select('*', { count: 'exact' })
        .eq('from_', folder)
        .eq('content', 'contains')
        .order('id', { ascending: true })
        .range(from, to)
        .throwOnError()
    for await (const rows of pages(query)) {
      const ids = rows.flatMap((row) => (row.to_ === null ? [] : [row.to_]))
      for (let index = 0; index < ids.length; index += 200) {
        const group = ids.slice(index, index + 200)
        const items = await Relation.dbApi
          .from()
          .select()
          .in('from_', group)
          .eq('content', 'item')
          .throwOnError()
        for (const memberId of group) {
          const membership = this.blocks.get(memberId)
          const [item, duplicate] = items.data.filter((row) => row.from_ === memberId)
          if (membership?.resolver !== resolverTypes.membership || duplicate || item?.to_ == null)
            continue
          const video = this.blocks.get(item.to_)
          const content = video && objectContent(video.content)
          const key = video && content && nativeKey(video.resolver, content)
          if (!video || !key || this.records.get(key)?.id !== video.id) continue
          if (!found.has(video.id)) found.set(video.id, membership)
        }
      }
    }
    this.memberships.set(folder, found)
    return found
  }

  private async link(from: number, to: number, content: string) {
    const existing = await Relation.dbApi
      .from()
      .select('id')
      .eq('from_', from)
      .eq('to_', to)
      .eq('content', content)
      .limit(1)
      .throwOnError()
    if (existing.data.length) return
    await Relation.dbApi.insert({ from_: from, to_: to, content }).throwOnError()
  }

  private async anchor(source: Source): Promise<StoredBlock> {
    const query = Block.dbApi.from().select()
    const matches = (row: StoredBlock) =>
      row.resolver === 'core.source.v1' && objectContent(row.content)?.id === source.id
    let anchor: StoredBlock | undefined
    if (source.block === null) {
      const result = await query
        .eq('resolver', 'core.source.v1')
        .order('id', { ascending: true })
        .throwOnError()
      anchor = result.data.find(matches)
    } else {
      const result = await query.eq('id', source.block).single().throwOnError()
      anchor = result.data
      if (!matches(anchor)) throw new Error('采集源的来源锚点不匹配，已停止写入。')
    }
    return this.saveContent(anchor, 'core.source.v1', {
      id: source.id,
      type: source.type,
      nickname: source.nickname,
    })
  }

  async reconcilePage(
    source: Source,
    graph: ReturnType<typeof favoriteGraph>,
    progress: Progress
  ): Promise<void> {
    if (graph.owner !== `user:${progress.scope.account_mid}`)
      throw new Error('本页缺少已确认的 B 站账号。')
    await this.load()
    for (const [key, { kind, record }] of graph.records) {
      const saved = await this.saveContent(this.records.get(key), resolverTypes[kind], record)
      this.records.set(key, saved)
      this.blocks.set(saved.id, saved)
    }

    const id = (key: string) => {
      const block = this.records.get(key)
      if (!block) throw new Error('B 站资料关联端点缺失。')
      return block.id
    }
    const folder = id(graph.folder)
    for (const [key, content] of graph.memberships) {
      const video = id(key)
      const memberships = await this.folderMemberships(folder)
      const membership = await this.saveContent(
        memberships.get(video),
        resolverTypes.membership,
        content
      )
      await this.link(membership.id, video, 'item')
      await this.link(folder, membership.id, 'contains')
      memberships.set(video, membership)
      this.blocks.set(membership.id, membership)
    }
    const root = id(graph.owner)
    await this.link(root, folder, 'owns')
    for (const { video, user } of graph.authors) await this.link(id(video), id(user), 'author')
    const anchor = await this.anchor(source)
    await this.link(anchor.id, root, 'collects')
    const state = { ...source.state, bilibili: progress }
    await Source.dbApi
      .update({ block: anchor.id, state })
      .eq('id', source.id)
      .select('id')
      .single()
      .throwOnError()
    source.block = anchor.id
    source.state = state
  }
}
