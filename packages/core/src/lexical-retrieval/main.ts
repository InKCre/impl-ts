import { z } from 'zod'

import { Block } from '../info-base'
import {
  CapabilityDelegationUnavailable,
  PeerManager,
  type PeerProtocolRequest,
  PeerProtocolResponseSchema,
  type PeerRef,
} from '../peer'
import { zinstance } from '../utils'

export const LEXICAL_RETRIEVAL_CAPABILITY = 'core.feature_retrieval.lexical.v1'
export const LEXICAL_TARGETS_CAPABILITY = 'core.feature_retrieval.lexical.targets.v1'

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

const LexicalTargetSchema = z.object({
  block: zinstance<Block>(Block),
  label: z.string(),
  matches_total: z.number().int().nonnegative().optional(),
  matches: z.array(LexicalRetrievalMatchSchema).min(1),
})

export const LexicalTargetsResultSchema = z.object({
  groups: z.array(LexicalTargetSchema),
})

const LexicalRecallMatchSchema = LexicalRetrievalMatchSchema.extend({
  block: z.object({ id: Block.shape.id, resolver: Block.shape.resolver }),
})

const CompactLexicalTargetsResultSchema = z.object({
  groups: z.array(
    LexicalTargetSchema.extend({ matches: z.array(LexicalRecallMatchSchema).min(1) })
  ),
})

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

/** 旧 Peer 的独立词法特征入口，也是检索程序不可用时的兼容路径。 */
export class LexicalRetrievalManager {
  static async retrieve(
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<LexicalRetrievalResult> {
    return this.delegate(
      LEXICAL_RETRIEVAL_CAPABILITY,
      LexicalRetrievalResultSchema,
      request,
      routeToPeer
    )
  }

  static async retrieveRecall(
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<LexicalRecallResult> {
    return this.retrieveTargets(LexicalTargetsResultSchema, request, routeToPeer)
  }

  /** Keep reading targets complete and request only the identity of each evidence Block. */
  static async retrieveCompactRecall(
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null = null
  ): Promise<CompactLexicalRecallResult> {
    return this.retrieveTargets(CompactLexicalTargetsResultSchema, request, routeToPeer, {
      compact: ['true'],
    })
  }

  private static async retrieveTargets<Result>(
    schema: z.ZodType<Result>,
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null,
    query?: PeerProtocolRequest['query']
  ): Promise<Result | LexicalRetrievalResult> {
    try {
      return await this.delegate(LEXICAL_TARGETS_CAPABILITY, schema, request, routeToPeer, query)
    } catch (error) {
      // An executed search must never be repeated against a different capability.
      if (!(error instanceof CapabilityDelegationUnavailable)) throw error
      return this.retrieve(request, routeToPeer)
    }
  }

  private static async delegate<Result>(
    capability: string,
    schema: z.ZodType<Result>,
    request: LexicalRetrievalRequest,
    routeToPeer: PeerRef | null,
    query?: PeerProtocolRequest['query']
  ): Promise<Result> {
    const normalized = LexicalRetrievalRequestSchema.parse(request)
    const delegated = await PeerManager.delegate(
      capability,
      { body: normalized, ...(query && { query }) },
      routeToPeer
    )
    const response = PeerProtocolResponseSchema.safeParse(delegated)
    if (
      !response.success ||
      response.data.status !== 200 ||
      !Object.prototype.hasOwnProperty.call(response.data, 'body')
    ) {
      throw new LexicalRetrievalDelegationError(
        response.success
          ? `Lexical retrieval Peer returned HTTP ${response.data.status}`
          : 'Lexical retrieval Peer returned an invalid response'
      )
    }
    const result = schema.safeParse(response.data.body)
    if (!result.success) {
      throw new LexicalRetrievalDelegationError('Lexical retrieval Peer returned an invalid result')
    }
    return result.data
  }
}
