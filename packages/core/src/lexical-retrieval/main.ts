import { z } from 'zod'

import { Block } from '../info-base'
import { zinstance } from '../utils'

export const LexicalEvidenceSchema = z.enum([
  'label_exact',
  'label_substring',
  'text_substring',
  'terms',
])

export const LexicalRetrievalMatchSchema = z.object({
  block: zinstance<Block>(Block),
  label: z.string(),
  excerpt: z.string(),
  evidence: LexicalEvidenceSchema,
  rank: z.number().nonnegative().finite(),
})

const LexicalRecallMatchSchema = LexicalRetrievalMatchSchema.extend({
  block: z.object({ id: Block.shape.id, resolver: Block.shape.resolver }),
})

export type LexicalEvidence = z.output<typeof LexicalEvidenceSchema>
export type LexicalRetrievalMatch = z.output<typeof LexicalRetrievalMatchSchema>
export type LexicalRecallMatch = z.output<typeof LexicalRecallMatchSchema>
export type LexicalGroup<Match extends LexicalRecallMatch = LexicalRecallMatch> = {
  block: Block
  label: string
  matches_total?: number
  matches: Match[]
}
