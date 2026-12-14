import { z } from 'zod'

import { Block } from '../info-base'
import {
  CapabilityDelegationUnavailable,
  type JsonValue,
  PeerManager,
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

export const LexicalTargetsResultSchema = z.object({
  groups: z.array(
    z.object({
      block: zinstance<Block>(Block),
      label: z.string(),
      matches: z.array(LexicalRetrievalMatchSchema).min(1),
    })
  ),
})

export type LexicalTargetsResult = z.output<typeof LexicalTargetsResultSchema>
export type LexicalRetrievalRequest = z.input<typeof LexicalRetrievalRequestSchema>
export type LexicalEvidence = z.output<typeof LexicalEvidenceSchema>
export type LexicalRetrievalMatch = z.output<typeof LexicalRetrievalMatchSchema>
export type LexicalRetrievalResult = z.output<typeof LexicalRetrievalResultSchema>

export type LexicalRecallResult = LexicalTargetsResult | LexicalRetrievalResult

export class LexicalRetrievalDelegationError extends Error {}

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
    try {
      return await this.delegate(
        LEXICAL_TARGETS_CAPABILITY,
        LexicalTargetsResultSchema,
        request,
        routeToPeer
      )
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
    routeToPeer: PeerRef | null
  ): Promise<Result> {
    const normalized = LexicalRetrievalRequestSchema.parse(request)
    const delegated = await PeerManager.delegate(
      capability,
      { body: normalized } as JsonValue,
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
