import { blocks, favorites, links } from './queries.ts'
import { parseRecord, resolverTypes, type BilibiliRecord, type Membership } from './schema.ts'

export const groupsByKind = {
  user: [{ role: 'folders', title: '已保存的收藏夹', relation: 'owns', target: 'folder' }],
  folder: [{ role: 'videos', title: '已保存的收藏条目', relation: 'favorites', target: 'video' }],
  video: [
    { role: 'author', title: 'UP 主', relation: 'author', target: 'user' },
    { role: 'folders', title: '所在收藏夹', relation: 'favorites', target: 'folder' },
  ],
  membership: [{ role: 'item', title: '视频', relation: 'item', target: 'video' }],
} as const
type Group = (typeof groupsByKind)[BilibiliRecord['kind']][number]

export type RelatedRecord = BilibiliRecord & { blockId: number; membership?: Membership }
export interface RelatedGroup {
  title: string
  role: Group['role']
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
  const group = groupsByKind[kind].find((entry) => entry.role === role)
  if (!group) throw new Error('此资料没有所选关系。')
  const { title, relation, target } = group
  const incoming = relation === 'favorites' && target === 'folder'
  const initial = await links([id], relation, incoming, offset, 51)
  const page = initial.slice(0, 50)
  const result = { title, role, nextOffset: initial.length > 50 ? offset + 50 : null }
  if (relation !== 'favorites') {
    const items = await records(
      page.map((edge) => edge.to_),
      target
    )
    return { ...result, items: [...items.values()] }
  }
  const entries = await favorites(page, { incoming, partial: offset > 0 || initial.length > 50 })
  const targets = await records(
    entries.map((entry) => entry[target]),
    target
  )
  const items: RelatedRecord[] = []
  for (const entry of entries) {
    const record = targets.get(entry[target])
    if (record) items.push({ ...record, membership: entry.membership })
  }
  return { ...result, items }
}
