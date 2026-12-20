import { z } from 'zod'
import { Block, Relation, Source } from '@inkcre/core'
import { favoriteType, readMembership, resolverTypes, type Membership } from './schema.ts'
import { nativeKey, type favoriteGraph } from './graph.ts'
import { linkQuery, rows } from './queries.ts'
import type { Progress, SubtitleProgress } from './progress.ts'
import type { SubtitleOriginal } from './subtitles.ts'

type StoredBlock = Pick<Block, 'id' | 'content' | 'resolver' | 'storage'>

const ContentSchema = z.record(z.string(), z.unknown())
function objectContent(content: string) {
  try {
    return ContentSchema.safeParse(JSON.parse(content)).data
  } catch {
    return undefined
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

  private async saveFavorites(folder: number, videos: Map<number, Membership>) {
    if (!videos.size) return
    const ids = [...videos.keys()]
    const edges = await rows((start, end) =>
      linkQuery('favorites').eq('from_', folder).in('to_', ids).range(start, end).throwOnError()
    )
    const existing = new Map<number, Relation>()
    for (const row of edges) {
      const edge = Relation.parse(row)
      if (existing.has(edge.to_))
        throw new Error('同一收藏夹内的视频存在重复收藏关系，未覆盖该条目。')
      existing.set(edge.to_, edge)
    }
    for (const [video, patch] of videos) {
      const edge = existing.get(video)
      const previous = edge && readMembership(edge.content)
      const content = JSON.stringify({ schema: favoriteType, ...previous, ...patch })
      if (!edge) {
        await Relation.dbApi.insert({ from_: folder, to_: video, content }).throwOnError()
      } else if (edge.content !== content) {
        await Relation.dbApi
          .update({ content })
          .eq('id', edge.id)
          .select('id')
          .single()
          .throwOnError()
      }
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
    if (existing.data.length) return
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

  private async saveSubtitle(video: number, original: SubtitleOriginal) {
    const existing = await Block.dbApi
      .from()
      .select('id,content')
      .eq('resolver', 'core.text.v1')
      .is('storage', null)
      .like('content', original.identity + '\n%')
      .order('id', { ascending: true })
      .limit(1)
      .throwOnError()
    const previous = existing.data?.[0]
    const block =
      previous ??
      (
        await Block.dbApi
          .insert({ resolver: 'core.text.v1', storage: null, content: original.content })
          .select('id')
          .single()
          .throwOnError()
      ).data
    if (previous && previous.content !== original.content)
      await Block.dbApi
        .update({ content: original.content })
        .eq('id', previous.id)
        .select('id')
        .single()
        .throwOnError()
    await this.link(video, block.id, 'subtitle')
  }

  async reconcilePage(
    source: Source,
    graph: PageGraph,
    progress: Progress,
    subtitles: SubtitleOriginal[] = [],
    subtitleProgress?: SubtitleProgress
  ): Promise<void> {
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
    const root = id(graph.owner)
    await this.link(root, folder, 'owns')
    await this.saveFavorites(
      folder,
      new Map(Array.from(graph.memberships, ([key, membership]) => [id(key), membership]))
    )
    for (const { video, user } of graph.authors) await this.link(id(video), id(user), 'author')
    const anchor = await this.anchor(source)
    await this.link(anchor.id, root, 'collects')
    for (const original of subtitles) {
      await this.saveSubtitle(id(`video:${original.aid}`), original)
    }
    const state = {
      ...source.state,
      bilibili: progress,
      ...(subtitleProgress && { bilibili_subtitles: { ...subtitleProgress } }),
    }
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
