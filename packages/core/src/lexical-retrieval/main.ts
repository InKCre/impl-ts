import { z } from 'zod'

import { Block } from '../info-base'
import { PeerManager, type PeerRef } from '../peer'
import { retrievalResult } from '../peer/response'
import { zinstance } from '../utils'

export const LEXICAL_RETRIEVAL_CAPABILITY = 'core.feature_retrieval.lexical.v1'

export const LexicalRetrievalRequestSchema = z.object({
  query: z.string().trim().min(1),
  limit: z.number().int().min(1).max(20).default(20),
})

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

export const LexicalRetrievalResultSchema = z.object({
  matches: z.array(LexicalRetrievalMatchSchema),
})

export type LexicalRetrievalRequest = z.input<typeof LexicalRetrievalRequestSchema>
export type LexicalEvidence = z.output<typeof LexicalEvidenceSchema>
export type LexicalRetrievalMatch = z.output<typeof LexicalRetrievalMatchSchema>
export type LexicalRetrievalResult = z.output<typeof LexicalRetrievalResultSchema>

export class LexicalRetrievalDelegationError extends Error {}

export class LexicalRetrievalManager {
  static async retrieve(
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<LexicalRetrievalResult> {
    const delegated = await PeerManager.delegate(
      LEXICAL_RETRIEVAL_CAPABILITY,
      { body: LexicalRetrievalRequestSchema.parse(request) },
      routeToPeer
    )
    return retrievalResult(
      delegated,
      LexicalRetrievalResultSchema,
      'Lexical retrieval',
      LexicalRetrievalDelegationError
    )
  }
}
