import { z } from 'zod'

import { Block } from '../info-base'
import { CapabilityDelegationUnavailable, type PeerProtocolRequest, type PeerRef } from '../peer'
import {
  BlockSearchFilters,
  SearchCursor,
  SearchLimit,
  SearchPageLimit,
  SearchText,
  retrievalDelegate,
  type RetrievalPage,
} from '../retrieval-page'
import { zinstance } from '../utils'

export const LEXICAL_RETRIEVAL_CAPABILITY = 'core.feature_retrieval.lexical.v1'
export const LEXICAL_TARGETS_CAPABILITY = 'core.feature_retrieval.lexical.targets.v1'

export const LexicalRetrievalRequestSchema = z.object({
  query: SearchText,
  limit: SearchPageLimit,
  filters: BlockSearchFilters.optional(),
  cursor: SearchCursor.optional(),
})

export const LexicalTargetsRequestSchema = LexicalRetrievalRequestSchema.extend({
  evidence_for: z
    .number()
    .int()
    .positive()
    .max(2 ** 31 - 1)
    .optional(),
  matches_limit: SearchLimit.optional(),
}).refine(
  ({ evidence_for, filters }) =>
    evidence_for === undefined || !filters || Object.keys(filters).length === 0,
  'Evidence lookup requires an unfiltered lexical query'
)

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
  next_cursor: SearchCursor.nullish(),
  matches: z.array(LexicalRetrievalMatchSchema),
})

const LexicalTargetSchema = z.object({
  block: zinstance<Block>(Block),
  label: z.string(),
  matches_total: z.number().int().nonnegative().optional(),
  matches: z.array(LexicalRetrievalMatchSchema).min(1),
})

export const LexicalTargetsResultSchema = z.object({
  next_cursor: SearchCursor.nullish(),
  groups: z.array(LexicalTargetSchema),
})

const LexicalRecallMatchSchema = LexicalRetrievalMatchSchema.extend({
  block: z.object({ id: Block.shape.id, resolver: Block.shape.resolver }),
})

const CompactLexicalTargetsResultSchema = z.object({
  next_cursor: SearchCursor.nullish(),
  groups: z.array(
    LexicalTargetSchema.extend({ matches: z.array(LexicalRecallMatchSchema).min(1) })
  ),
})

export type LexicalTargetsRequest = z.input<typeof LexicalTargetsRequestSchema>
export type LexicalTargetsResult = z.output<typeof LexicalTargetsResultSchema>
export type LexicalRetrievalRequest = z.input<typeof LexicalRetrievalRequestSchema>
export type LexicalEvidence = z.output<typeof LexicalEvidenceSchema>
export type LexicalRetrievalMatch = z.output<typeof LexicalRetrievalMatchSchema>
export type LexicalRetrievalResult = z.output<typeof LexicalRetrievalResultSchema>

export type LexicalRecallResult = LexicalTargetsResult | LexicalRetrievalResult
export type LexicalRecallMatch = z.output<typeof LexicalRecallMatchSchema>
export type CompactLexicalRecallResult =
  | z.output<typeof CompactLexicalTargetsResultSchema>
  | LexicalRetrievalResult

export class LexicalRetrievalDelegationError extends Error {}

const delegate = retrievalDelegate('Lexical', LexicalRetrievalDelegationError)

/** 旧 Peer 的独立词法特征入口，也是检索程序不可用时的兼容路径。 */
export class LexicalRetrievalManager {
  static async retrieve(
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<RetrievalPage<LexicalRetrievalResult>> {
    return delegate(
      LEXICAL_RETRIEVAL_CAPABILITY,
      LexicalRetrievalResultSchema,
      { body: LexicalRetrievalRequestSchema.parse(request) },
      routeToPeer
    )
  }

  static async retrieveRecall(
    request: LexicalTargetsRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<RetrievalPage<LexicalRecallResult>> {
    return this.retrieveTargets(LexicalTargetsResultSchema, request, routeToPeer)
  }

  /** Keep reading targets complete and request only the identity of each evidence Block. */
  static async retrieveCompactRecall(
    request: LexicalTargetsRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<RetrievalPage<CompactLexicalRecallResult>> {
    return this.retrieveTargets(CompactLexicalTargetsResultSchema, request, routeToPeer, {
      compact: ['true'],
    })
  }

  private static async retrieveTargets<Result>(
    schema: z.ZodType<Result>,
    request: LexicalTargetsRequest,
    routeToPeer: PeerRef | null,
    query?: PeerProtocolRequest['query']
  ): Promise<RetrievalPage<Result | LexicalRetrievalResult>> {
    const { matches_limit, ...body } = LexicalTargetsRequestSchema.parse(request)
    const options =
      matches_limit === undefined ? query : { ...query, matches_limit: [String(matches_limit)] }
    try {
      return await delegate(
        LEXICAL_TARGETS_CAPABILITY,
        schema,
        { body, ...(options && { query: options }) },
        routeToPeer
      )
    } catch (error) {
      // An executed search must never be repeated against a different capability.
      if (
        !(error instanceof CapabilityDelegationUnavailable) ||
        body.evidence_for !== undefined ||
        body.cursor
      )
        throw error
      return this.retrieve(request, routeToPeer)
    }
  }
}
