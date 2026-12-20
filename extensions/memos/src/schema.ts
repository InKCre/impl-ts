import { z } from 'zod'
import type { Relation } from '@inkcre/core'

const timestamp = z.iso.datetime({ offset: true })

export const memoSchema = z.strictObject({
  body: z.string(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
  archived: z.boolean().default(false),
  visibility: z.enum(['private', 'protected', 'public']).default('private'),
  pinned: z.boolean().default(false),
})

export const memoAttachmentSchema = z.strictObject({
  filename: z.string(),
  media_type: z.string(),
  size: z.number().int().nonnegative(),
  created_at: timestamp,
})

export type Memo = z.infer<typeof memoSchema>
export type MemoAttachment = z.infer<typeof memoAttachmentSchema>

export interface SolvedMemoAttachment {
  id: number
  root: MemoAttachment
  contentId: number | null
}

export interface SolvedMemo {
  root: Memo
  attachments: SolvedMemoAttachment[]
  parentId: number | null
  referenceIds: number[]
}

export function memoLinks(
  relations: readonly Pick<Relation, 'from_' | 'to_' | 'content'>[],
  id: number
) {
  const attachments = new Map<number, number>()
  const parents: number[] = []
  const references: number[] = []
  for (const relation of relations) {
    if (relation.from_ !== id) continue
    if (relation.content === 'parent') parents.push(relation.to_)
    if (relation.content === 'reference') references.push(relation.to_)
    if (!relation.content.startsWith('attachment:')) continue
    const suffix = relation.content.slice('attachment:'.length)
    const index = Number(suffix)
    if (!/^\d+$/.test(suffix) || !Number.isSafeInteger(index) || attachments.has(index)) {
      throw new Error('Invalid memo attachment position.')
    }
    attachments.set(index, relation.to_)
  }
  if (parents.length > 1) throw new Error('Memo has more than one parent.')
  // Graph previews may receive a slice of the memo's incident relations.
  const ordered = [...attachments].sort(([a], [b]) => a - b).map(([, target]) => target)
  return { attachmentIds: ordered, parentId: parents[0] ?? null, referenceIds: references }
}
