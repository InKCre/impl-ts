import { Block, Relation, Source } from '@inkcre/core'
import { NativeIdSchema, resolverTypes, type Membership } from './schema.ts'
import { knownFields, type GraphRecord, type SourceGraphBatch } from './graph.ts'
import { favoriteSchema, favorites, links, rows, type Favorite } from './queries.ts'
import type { Progress, SubtitleProgress } from './progress.ts'
import type { SubtitleOriginal } from './subtitles.ts'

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

function nativeKey(resolver: string, content: Record<string, unknown>): string | null {
  const kind =
    resolver === resolverTypes.user
      ? 'user'
      : resolver === resolverTypes.folder
        ? 'folder'
        : resolver === resolverTypes.video
          ? 'video'
          : null
  if (!kind) return null
  const identity = NativeIdSchema.safeParse(
    content[kind === 'user' ? 'mid' : kind === 'folder' ? 'id' : 'aid']
  )
  return identity.success ? `${kind}:${identity.data}` : null
}

export class BilibiliRepository {
  private readonly records = new Map<string, StoredBlock>()

  private async load(records: GraphRecord[]) {
    const needed = records.filter((record) => !this.records.has(record.key))
    if (!needed.length) return
    const ids = needed.map((record) => {
      const key = nativeKey(record.resolver, record.content)
      if (key !== record.key) throw new Error('B 站对象缺少可确认的原生身份。')
      return key.split(':')[1]
    })
    const pattern = `"(mid|id|aid)"[[:space:]]*:[[:space:]]*"(${ids.join('|')})"`
    const existing = await rows((start, end) =>
      Block.dbApi
        .from()
        .select('*', { count: 'exact' })
        .in('resolver', [...new Set(needed.map((record) => record.resolver))])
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

  private async saveRecord(record: GraphRecord): Promise<StoredBlock> {
    const previous = this.records.get(record.key)
    const saved = await this.saveContent(previous, record.resolver, record.content)
    this.records.set(record.key, saved)
    return saved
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
    const known = knownFields(patch)
    if (previous && 'legacy' in previous) {
      await this.saveContent(previous.legacy, resolverTypes.membership, known)
      return
    }
    const content = JSON.stringify({ schema: favoriteSchema, ...previous?.membership, ...known })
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
    graph: SourceGraphBatch,
    progress: Progress,
    subtitles: SubtitleOriginal[] = [],
    subtitleProgress?: SubtitleProgress
  ): Promise<void> {
    await this.load(graph.records)
    const ids = new Map<string, number>()
    const videos: number[] = []
    let folder: number | undefined
    for (const record of graph.records) {
      const saved = await this.saveRecord(record)
      ids.set(record.key, saved.id)
      if (record.resolver === resolverTypes.video) videos.push(saved.id)
      if (record.resolver === resolverTypes.folder) folder = saved.id
    }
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
    for (const edge of graph.relations) {
      const from = ids.get(edge.from_key)
      const to = ids.get(edge.to_key)
      if (!from || !to) throw new Error('B 站资料关联端点缺失。')
      if (typeof edge.content === 'string') await this.link(from, to, edge.content)
      else await this.saveFavorite(from, to, edge.content, existing)
    }
    const root = ids.get(`user:${progress.scope.account_mid}`)
    if (!root) throw new Error('本页缺少已确认的 B 站账号。')
    const anchor = await this.anchor(source)
    await this.link(anchor.id, root, 'collects')
    for (const original of subtitles) {
      const video = ids.get(`video:${original.aid}`)
      if (!video) throw new Error('字幕找不到本页对应的视频。')
      await this.saveSubtitle(video, original)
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
