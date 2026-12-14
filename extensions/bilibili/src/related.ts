import { blocks, favorites, links } from './queries.ts'
import { parseRecord, resolverTypes, type BilibiliRecord, type Membership } from './schema.ts'

export type RelatedRecord = BilibiliRecord & { blockId: number; membership?: Membership }
export interface RelatedGroup {
  title: string
  role: 'folders' | 'videos' | 'author' | 'item'
  items: RelatedRecord[]
  nextOffset: number | null
}

async function records(ids: number[], kind: BilibiliRecord['kind']) {
  const result = new Map<number, RelatedRecord>()
  for (const block of await blocks(ids)) {
    if (block.resolver !== resolverTypes[kind]) continue
    const content = await block.getHydratedContent()
    if (typeof content !== 'string') throw new Error('B 站资料应为文本记录。')
    const value = parseRecord(block.resolver, JSON.parse(content))
    if (value?.kind === kind) result.set(block.id, { ...value, blockId: block.id })
  }
  return result
}

export async function readRelated(
  id: number,
  kind: BilibiliRecord['kind'],
  role: RelatedGroup['role'],
  offset: number
): Promise<RelatedGroup> {
  const readingFolder = kind === 'folder' && role === 'videos'
  const readingVideo = kind === 'video' && role === 'folders'
  if (readingFolder || readingVideo) {
    const initial = await links([id], 'favorites', readingVideo, offset, 51)
    const entries = await favorites(initial.slice(0, 50), {
      incoming: readingVideo,
      partial: offset > 0 || initial.length > 50,
    })
    const endpoint = readingVideo ? 'folder' : 'video'
    const targets = await records(
      entries.map((entry) => entry[endpoint]),
      endpoint
    )
    const items: RelatedRecord[] = []
    for (const entry of entries) {
      const target = targets.get(entry[endpoint])
      if (target) items.push({ ...target, membership: entry.membership })
    }
    return {
      title: readingFolder ? '已保存的收藏条目' : '所在收藏夹',
      role,
      items,
      nextOffset: initial.length > 50 ? offset + 50 : null,
    }
  }
  const config =
    kind === 'user' && role === 'folders'
      ? (['已保存的收藏夹', 'owns', 'folder'] as const)
      : kind === 'video' && role === 'author'
        ? (['UP 主', 'author', 'user'] as const)
        : kind === 'membership' && role === 'item'
          ? (['视频', 'item', 'video'] as const)
          : null
  if (!config) throw new Error('此资料没有所选关系。')
  const [title, relation, target] = config
  const initial = await links([id], relation, false, offset, 51)
  const items = await records(
    initial.slice(0, 50).map((edge) => edge.to_),
    target
  )
  return {
    title,
    role,
    items: [...items.values()],
    nextOffset: initial.length > 50 ? offset + 50 : null,
  }
}
