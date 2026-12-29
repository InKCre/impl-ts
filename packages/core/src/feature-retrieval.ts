import { z } from 'zod'
import { PeerManager, PeerProtocolResponseSchema, type PeerRef } from './peer'
import { FeatureSchema, RetrievalItemSchema, FeatureErrorSchema } from './retrieval'
import {
  SearchCursor,
  SearchText,
  SearchPageLimit,
  SearchLimit,
  BlockSearchFilters,
  type RetrievalPage,
} from './retrieval-page'

export const FEATURE_RETRIEVAL_CAPABILITY = 'core.feature_retrieval.v1'

const id = z
  .number()
  .int()
  .positive()
  .max(2 ** 31 - 1)
const base64 = z.string().min(1).max(14_000_000)
const region = z
  .strictObject({
    left: z.number().min(0),
    top: z.number().min(0),
    right: z.number().max(1),
    bottom: z.number().max(1),
  })
  .refine((r) => r.left < r.right && r.top < r.bottom)

export const FeatureQuerySchema = z
  .strictObject({
    query: SearchText.optional(),
    features: z
      .array(FeatureSchema)
      .min(1)
      .refine((names) => new Set(names).size === names.length),
    reference: z
      .union([
        z.strictObject({
          block: id,
          at_ms: z.number().int().nonnegative().optional(),
          region: region.optional(),
        }),
        z.strictObject({ image_base64: base64, region: region.optional() }),
        z.strictObject({ audio_base64: base64 }),
      ])
      .optional(),
    target: z.enum(['media', 'block']).optional(),
    profile: id.optional(),
    filters: BlockSearchFilters.optional(),
    min_score: z.number().min(-1).max(1).optional(),
    entity_types: z
      .array(z.enum(['block', 'relation']))
      .min(1)
      .optional(),
    limit: SearchPageLimit,
    matches_limit: SearchLimit.optional(),
    evidence_for: id.optional(),
    cursor: SearchCursor.optional(),
  })
  .refine((q) => !!(q.query || q.reference), 'Supply query text or a reference')
  .refine(
    (q) =>
      q.target !== 'block' ||
      (q.features.length === 1 && q.features[0] === 'lexical' && !q.evidence_for),
    'Individual Block lookup requires lexical alone without evidence_for'
  )
  .refine(
    (q) =>
      q.evidence_for === undefined ||
      (q.features.length === 1 &&
        q.features[0] === 'lexical' &&
        !Object.keys(q.filters ?? {}).length),
    'Evidence lookup requires an unfiltered lexical query'
  )

export const FeatureResultSchema = z.object({
  status: z.enum(['found', 'not_found', 'limit_reached', 'failed']),
  items: z.array(RetrievalItemSchema),
  errors: z.array(FeatureErrorSchema).nullish(),
  next_cursor: SearchCursor.nullish(),
})
export type FeatureQuery = z.input<typeof FeatureQuerySchema>
export type FeatureResult = z.output<typeof FeatureResultSchema>
export class FeatureRetrievalDelegationError extends Error {}

export class FeatureRetrievalManager {
  /** Continue with both next_cursor and the Peer returned on this page. */
  static async retrieve(
    request: FeatureQuery,
    routeToPeer: PeerRef | null = null
  ): Promise<RetrievalPage<FeatureResult>> {
    const body = FeatureQuerySchema.parse(request)
    const { peer, response } = await PeerManager.delegateWithPeer(
      FEATURE_RETRIEVAL_CAPABILITY,
      { body },
      routeToPeer
    )
    const envelope = PeerProtocolResponseSchema.safeParse(response)
    if (!envelope.success)
      throw new FeatureRetrievalDelegationError('Invalid feature retrieval response')
    if (envelope.data.status !== 200)
      throw new FeatureRetrievalDelegationError(`Feature retrieval HTTP ${envelope.data.status}`)
    const page = FeatureResultSchema.safeParse(envelope.data.body)
    if (!page.success) throw new FeatureRetrievalDelegationError('Invalid feature retrieval result')
    return { ...page.data, peer }
  }
}
