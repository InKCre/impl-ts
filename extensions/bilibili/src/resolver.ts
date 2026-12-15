import { markRaw } from 'vue'
import { Resolver, type ProjectionOptions } from '@inkcre/core'
import { parseRecord, recordTitle, resolverTypes, type BilibiliRecord } from './schema.ts'
import { readRelated, type RelatedGroup } from './related.ts'
import BilibiliContent from './BilibiliContent.vue'
import BilibiliPreview from './BilibiliPreview.vue'

export type { RelatedGroup, RelatedRecord } from './related.ts'
export interface SolvedBilibili {
  value: BilibiliRecord
  groups: RelatedGroup[]
}

export abstract class BilibiliResolver extends Resolver<string, SolvedBilibili> {
  static readonly previewRenderer = markRaw(BilibiliPreview)
  static readonly solvedContentRenderer = markRaw(BilibiliContent)

  async readGroup(role: RelatedGroup['role'], offset = 0): Promise<RelatedGroup> {
    const value = parseRecord(this.block.resolver, JSON.parse(await this.getRawContent()))
    if (!value) throw new Error('无法识别 B 站资料类型。')
    return readRelated(this.block.id, value.kind, role, offset)
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedBilibili> {
    const value = parseRecord(this.block.resolver, JSON.parse(await this.getRawContent(options)))
    if (!value) throw new Error('无法识别 B 站资料类型。')
    const roles: RelatedGroup['role'][] =
      value.kind === 'user'
        ? ['folders']
        : value.kind === 'folder'
          ? ['videos']
          : value.kind === 'video'
            ? ['author', 'folders']
            : ['item']
    return {
      value,
      groups: await Promise.all(
        roles.map((role) => readRelated(this.block.id, value.kind, role, 0))
      ),
    }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    const value = parseRecord(this.block.resolver, JSON.parse(await this.getRawContent(options)))
    if (!value) throw new Error('无法识别 B 站资料类型。')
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
