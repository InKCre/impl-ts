import { markRaw } from 'vue'
import { Block, Relation, Resolver, type ProjectionOptions } from '@inkcre/core'
import {
  parseRecord,
  recordTitle,
  resolverTypes,
  type BilibiliRecord,
  type Membership,
} from './schema.ts'
import BilibiliContent from './BilibiliContent.vue'
import BilibiliPreview from './BilibiliPreview.vue'

const groupsByKind = {
  user: [{ role: 'folders', title: '已保存的收藏夹', edges: ['owns'], target: 'folder' }],
  folder: [
    {
      role: 'videos',
      title: '已保存的收藏条目',
      edges: ['contains', 'item'],
      target: 'video',
    },
  ],
  video: [
    { role: 'author', title: 'UP 主', edges: ['author'], target: 'user' },
    {
      role: 'folders',
      title: '所在收藏夹',
      edges: ['item', 'contains'],
      target: 'folder',
      reverse: true,
    },
  ],
  membership: [{ role: 'item', title: '视频', edges: ['item'], target: 'video' }],
} as const
type Group = (typeof groupsByKind)[BilibiliRecord['kind']][number]

export type RelatedRecord = BilibiliRecord & { blockId: number; membership?: Membership }
export interface RelatedGroup {
  title: string
  role: Group['role']
  items: RelatedRecord[]
  nextOffset: number | null
}
export interface SolvedBilibili {
  value: BilibiliRecord
  groups: RelatedGroup[]
}

async function recordBlock(block: Block): Promise<RelatedRecord | null> {
  const content = await block.getHydratedContent()
  if (typeof content !== 'string') throw new Error('B 站资料应为文本记录。')
  const value = parseRecord(block.resolver, JSON.parse(content))
  return value ? { ...value, blockId: block.id } : null
}

async function edges(
  ids: number[],
  role: Group['edges'][number],
  from: 'from_' | 'to_',
  offset: number,
  limit: number
) {
  if (!ids.length) return []
  const result = await Relation.dbApi
    .from()
    .select()
    .in(from, ids)
    .eq('content', role)
    .order('id', { ascending: true })
    .range(offset, offset + limit - 1)
    .throwOnError()
  return result.data.map((row) => Relation.parse(row))
}

async function records(ids: number[]) {
  const result = await Promise.all((await Block.getMany(ids)).map(recordBlock))
  return result.filter((value) => value !== null)
}

export abstract class BilibiliResolver extends Resolver<string, SolvedBilibili> {
  static readonly previewRenderer = markRaw(BilibiliPreview)
  static readonly solvedContentRenderer = markRaw(BilibiliContent)

  private async readValue(options: ProjectionOptions = {}) {
    const value = parseRecord(this.block.resolver, JSON.parse(await this.getRawContent(options)))
    if (!value) throw new Error('无法识别 B 站资料类型。')
    return value
  }

  private async page(group: Group, offset = 0): Promise<RelatedGroup> {
    const { title, role, target } = group
    const [first, second] = group.edges
    const reverse = 'reverse' in group
    const [from, to] = reverse ? (['to_', 'from_'] as const) : (['from_', 'to_'] as const)
    const initial = await edges([this.block.id], first, from, offset, 51)
    const ids = initial.slice(0, 50).map((row) => row[to])
    const rows = await records(ids)
    const nextOffset = initial.length > 50 ? offset + 50 : null
    if (!second) {
      return { title, role, items: rows.filter((row) => row.kind === target), nextOffset }
    }

    const memberships = rows.filter((row) => row.kind === 'membership')
    const memberIds = reverse ? ids : memberships.map((row) => row.blockId)
    const links = await edges(memberIds, second, from, 0, 100)
    const targets = await records(links.map((link) => link[to]))
    const items: RelatedRecord[] = []
    for (const membership of memberships) {
      const link = links.find((row) => row[from] === membership.blockId)
      const item = targets.find((row) => row.blockId === link?.[to])
      if (item?.kind === target) items.push({ ...item, membership: membership.record })
    }
    return { title, role, items, nextOffset }
  }

  async readGroup(role: RelatedGroup['role'], offset = 0): Promise<RelatedGroup> {
    const value = await this.readValue()
    const group = groupsByKind[value.kind].find((group) => group.role === role)
    if (!group) throw new Error('此资料没有所选关系。')
    return this.page(group, offset)
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedBilibili> {
    const value = await this.readValue(options)
    return {
      value,
      groups: await Promise.all(groupsByKind[value.kind].map((group) => this.page(group))),
    }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    const value = await this.readValue(options)
    const description =
      value.kind === 'video' || value.kind === 'folder' ? value.record.description : undefined
    return [recordTitle(value), description].filter(Boolean).join('\n')
  }
}

export class UserResolver extends BilibiliResolver {
  static readonly type = resolverTypes.user
}
export class FolderResolver extends BilibiliResolver {
  static readonly type = resolverTypes.folder
}
export class VideoResolver extends BilibiliResolver {
  static readonly type = resolverTypes.video
}
export class MembershipResolver extends BilibiliResolver {
  static readonly type = resolverTypes.membership
}
