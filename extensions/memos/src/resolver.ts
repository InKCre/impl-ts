import { markRaw } from 'vue'
import { Block, Relation, Resolver, type ProjectionOptions } from '@inkcre/core'
import MemoAttachmentContent from './MemoAttachmentContent.vue'
import MemoAttachmentPreview from './MemoAttachmentPreview.vue'
import MemoContent from './MemoContent.vue'
import MemoPreview from './MemoPreview.vue'
import {
  memoAttachmentSchema,
  memoLinks,
  memoSchema,
  type SolvedMemo,
  type SolvedMemoAttachment,
} from './schema'

function attachment(block: Block, relations: readonly Relation[]): SolvedMemoAttachment {
  const targets = relations.filter(
    ({ from_, content }) => from_ === block.id && content === 'content'
  )
  if (targets.length > 1) throw new Error('Memo attachment has more than one content block.')
  return {
    id: block.id,
    root: memoAttachmentSchema.parse(JSON.parse(block.content)),
    contentId: targets[0]?.to_ ?? null,
  }
}

async function attachmentContentLinks(ids: number[]) {
  const relations: Relation[] = []
  let cursor: number | undefined
  const limit = 1000
  do {
    const page = await Relation.getEndpointPage({
      blockIds: ids,
      endpoint: 'from_',
      contents: ['content'],
      cursor,
      limit,
    })
    relations.push(...page)
    cursor = page.length === limit ? page.at(-1)?.id : undefined
  } while (cursor !== undefined)
  return relations
}

export class MemoResolver extends Resolver<string, SolvedMemo> {
  static readonly type = 'extensions.memos.memo.v1'
  static readonly previewRenderer = markRaw(MemoPreview)
  static readonly solvedContentRenderer = markRaw(MemoContent)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedMemo> {
    const root = memoSchema.parse(JSON.parse(await this.getRawContent(options)))
    const relations = await this.getRelations({ includeIn: false, refresh: options.refresh })
    const { attachmentIds, parentId, referenceIds } = memoLinks(relations, this.block.id)
    const [blocks, contents] = await Promise.all([
      Block.getMany(attachmentIds),
      attachmentContentLinks(attachmentIds),
    ])
    const attachments = new Map(
      blocks
        .filter((block) => block.resolver === MemoAttachmentResolver.type)
        .map((block) => [block.id, attachment(block, contents)])
    )
    return {
      root,
      attachments: attachmentIds.flatMap((id) => {
        const item = attachments.get(id)
        return item ? [item] : []
      }),
      parentId,
      referenceIds,
    }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    return memoSchema.parse(JSON.parse(await this.getRawContent(options))).body
  }
}

export class MemoAttachmentResolver extends Resolver<string, SolvedMemoAttachment> {
  static readonly type = 'extensions.memos.attachment.v2'
  static readonly previewRenderer = markRaw(MemoAttachmentPreview)
  static readonly solvedContentRenderer = markRaw(MemoAttachmentContent)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedMemoAttachment> {
    const relations = await this.getRelations({ includeIn: false, refresh: options.refresh })
    return attachment(this.block, relations)
  }

  async getText(): Promise<string> {
    return memoAttachmentSchema.parse(JSON.parse(this.block.content)).filename
  }
}
