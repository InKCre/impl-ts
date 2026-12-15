import { Relation } from '@inkcre/core'
import { blocks, linkQuery, rows } from './queries.ts'
import {
  parseRecord,
  readMembership,
  resolverTypes,
  type BilibiliRecord,
  type Membership,
} from './schema.ts'

const pageSize = 50
export const groupsByKind = {
  user: [{ role: 'folders', title: '已保存的收藏夹', relation: 'owns', target: 'folder' }],
  folder: [{ role: 'videos', title: '已保存的收藏条目', relation: 'favorites', target: 'video' }],
  video: [
    { role: 'author', title: 'UP 主', relation: 'author', target: 'user' },
    { role: 'folders', title: '所在收藏夹', relation: 'favorites', target: 'folder' },
  ],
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
    result.set(block.id, { ...value, blockId: block.id })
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
  const [source, endpoint] = incoming ? (['to_', 'from_'] as const) : (['from_', 'to_'] as const)
  const edges = await rows(
    (start, end) => linkQuery(relation).eq(source, id).range(start, end).throwOnError(),
    offset,
    pageSize + 1
  )
  const page = edges.slice(0, pageSize).map((edge) => Relation.parse(edge))
  const targets = await records(
    page.map((edge) => edge[endpoint]),
    target
  )
  const result = { title, role, nextOffset: edges.length > pageSize ? offset + pageSize : null }
  if (relation !== 'favorites') return { ...result, items: [...targets.values()] }
  const items: RelatedRecord[] = []
  for (const edge of page) {
    const record = targets.get(edge[endpoint])
    if (record) items.push({ ...record, membership: readMembership(edge.content) })
  }
  return { ...result, items }
}
