import { Block, Relation, Source } from '@inkcre/core'
import { resolverTypes, type Membership } from './schema.ts'
import { nativeKey, type favoriteGraph } from './graph.ts'
import { favoriteSchema, favorites, links, rows, type Favorite } from './queries.ts'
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

type PageGraph = ReturnType<typeof favoriteGraph>

export class BilibiliRepository {
  private readonly records = new Map<string, StoredBlock>()

  private async load(records: PageGraph['records']) {
    const needed = [...records].filter(([key]) => !this.records.has(key))
    if (!needed.length) return
    const ids = needed.map(([key]) => key.split(':')[1])
    const pattern = `"(mid|id|aid)"[[:space:]]*:[[:space:]]*"(${ids.join('|')})"`
    const existing = await rows((start, end) =>
      Block.dbApi
        .from()
        .select('*', { count: 'exact' })
        .in('resolver', [...new Set(needed.map(([, value]) => resolverTypes[value.kind]))])
        .is('storage', null)
        .filter('content', 'match', pattern)
        .order('id', { ascending: true })
        .range(start, end)
        .throwOnError()
    )
    for (const row of existing) {
      const content = objectContent(row.content)
      const key = content && nativeKey(row.resolver, content)
      if (key && !this.records.has(key)) this.records.set(key, row)
    }
  }

  private async saveContent(
    previous: StoredBlock | undefined,
    resolver: string,
    patch: Record<string, unknown>
  ) {
    const original = previous ? objectContent(previous.content) : null
    const value = { ...original, ...patch }
    if (previous && JSON.stringify(original) === JSON.stringify(value)) return previous
    const content = JSON.stringify(value)
    const query = previous
      ? Block.dbApi.update({ content }).eq('id', previous.id)
      : Block.dbApi.insert({ resolver, storage: null, content })
    const result = await query.select().single().throwOnError()
    return result.data
  }

  private async saveFavorite(
    folder: number,
    video: number,
    patch: Membership,
    existing: Favorite[]
  ) {
    const matches = existing.filter((entry) => entry.folder === folder && entry.video === video)
    const previous = matches[0]
    if (matches.length > 1 || (previous && 'legacy' in previous && previous.ambiguous))
      throw new Error('收藏条目存在多个归属或重复记录，未覆盖该条目。')
    if (previous && 'legacy' in previous) {
      await this.saveContent(previous.legacy, resolverTypes.membership, patch)
      return
    }
    const content = JSON.stringify({ schema: favoriteSchema, ...previous?.membership, ...patch })
    if (!previous) {
      await Relation.dbApi.insert({ from_: folder, to_: video, content }).throwOnError()
    } else if (previous.relation.content !== content) {
      await Relation.dbApi
        .update({ content })
        .eq('id', previous.relation.id)
        .select('id')
        .single()
        .throwOnError()
    }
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
    if (existing.data?.length) return
    await Relation.dbApi.insert({ from_: from, to_: to, content }).throwOnError()
  }

  private async anchor(source: Source): Promise<StoredBlock> {
    let anchor: StoredBlock | undefined
    if (source.block !== null) {
      const result = await Block.dbApi
        .from()
        .select()
        .eq('id', source.block)
        .single()
        .throwOnError()
      anchor = result.data
    } else {
      const anchors = await rows((start, end) =>
        Block.dbApi
          .from()
          .select('*', { count: 'exact' })
          .eq('resolver', 'core.source.v1')
          .filter('content', 'match', `"id"[[:space:]]*:[[:space:]]*${source.id}[[:space:]]*[,}]`)
          .order('id', { ascending: true })
          .range(start, end)
          .throwOnError()
      )
      anchor = anchors.find((row) => objectContent(row.content)?.id === source.id)
    }
    if (
      anchor &&
      (anchor.resolver !== 'core.source.v1' || objectContent(anchor.content)?.id !== source.id)
    )
      throw new Error('采集源的来源锚点不匹配，已停止写入。')
    return this.saveContent(anchor, 'core.source.v1', {
      id: source.id,
      type: source.type,
      nickname: source.nickname,
    })
  }

  async reconcilePage(source: Source, graph: PageGraph, progress: Progress): Promise<void> {
    if (graph.owner !== `user:${progress.scope.account_mid}`)
      throw new Error('本页缺少已确认的 B 站账号。')
    await this.load(graph.records)
    for (const [key, { kind, record }] of graph.records) {
      this.records.set(
        key,
        await this.saveContent(this.records.get(key), resolverTypes[kind], record)
      )
    }
    const id = (key: string) => {
      const block = this.records.get(key)
      if (!block) throw new Error('B 站资料关联端点缺失。')
      return block.id
    }
    const folder = id(graph.folder)
    const videos = [...graph.memberships.keys()].map(id)
    const existing: Favorite[] = []
    const edges = await links(videos, 'favorites', true)
    for (let i = 0; i < edges.length; i += 100) {
      const batch = await favorites(edges.slice(i, i + 100), {
        incoming: true,
        partial: edges.length > 100,
        folder,
      })
      existing.push(...batch)
    }
    const root = id(graph.owner)
    await this.link(root, folder, 'owns')
    for (const [key, membership] of graph.memberships)
      await this.saveFavorite(folder, id(key), membership, existing)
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
