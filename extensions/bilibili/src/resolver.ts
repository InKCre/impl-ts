import { markRaw } from 'vue'
import { Resolver, type ProjectionOptions } from '@inkcre/core'
import { parseRecord, recordTitle, resolverTypes, type BilibiliRecord } from './schema.ts'
import { groupsByKind, readRelated, type RelatedGroup } from './related.ts'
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

  private async readValue(options: ProjectionOptions = {}) {
    const value = parseRecord(this.block.resolver, JSON.parse(await this.getRawContent(options)))
    if (!value) throw new Error('无法识别 B 站资料类型。')
    return value
  }

  async readGroup(role: RelatedGroup['role'], offset = 0): Promise<RelatedGroup> {
    const value = await this.readValue()
    return readRelated(this.block.id, value.kind, role, offset)
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedBilibili> {
    const value = await this.readValue(options)
    return {
      value,
      groups: await Promise.all(
        groupsByKind[value.kind].map(({ role }) => readRelated(this.block.id, value.kind, role, 0))
      ),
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
