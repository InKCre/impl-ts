import { z } from 'zod'

const maxDatabaseId = 2 ** 31 - 1

function hasCanonicalEntityId(entity: string): boolean {
  const id = entity.slice(entity.indexOf(':') + 1)
  const number = Number(id)
  return Number.isInteger(number) && number > 0 && number <= maxDatabaseId && String(number) === id
}

const BlockEntitySchema = z.templateLiteral(['block:', z.string()]).refine(hasCanonicalEntityId)
const RelationEntitySchema = z
  .templateLiteral(['relation:', z.string()])
  .refine(hasCanonicalEntityId)
export const RetrievalEntitySchema = z.union([BlockEntitySchema, RelationEntitySchema])

export const FeatureSchema = z.enum([
  'lexical',
  'semantic',
  'exact',
  'duplicate',
  'shape',
  'words',
  'sound',
])
const MediaBlockId = z.number().int().positive().max(maxDatabaseId)
const FeatureEvidenceSchema = z.union([
  z.strictObject({
    kind: z.string(),
    entity: RetrievalEntitySchema,
    resolver: z.string().optional(),
    label: z.string().optional(),
  }),
  z.strictObject({
    kind: z.string(),
    entity: BlockEntitySchema,
    at_ms: z.number().int().nonnegative().nullish(),
    text_block: MediaBlockId.nullish(),
    copies: z.array(MediaBlockId),
  }),
])
const EdgeDirectionSchema = z.enum(['in', 'out'])
const MatchCountSchema = z.number().int().nonnegative()

export const RetrievalReasonSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('seed'),
    rank: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal('feature'),
    feature: FeatureSchema,
    rank: z.number().int().positive(),
    score: z.number().nullish(),
    profile: z.number().int().positive().nullish(),
    excerpt: z.string().nullish(),
    matches_total: MatchCountSchema.nullish(),
    matches_shown: MatchCountSchema.nullish(),
    summary: z.string().nullish(),
    evidence: FeatureEvidenceSchema.nullish(),
  }),
  z.strictObject({
    kind: z.literal('propagation'),
    seed: BlockEntitySchema,
    blocks: z.array(BlockEntitySchema),
    relations: z.array(RelationEntitySchema),
    contribution: z.number().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal('structure'),
    from: BlockEntitySchema,
    relation: RelationEntitySchema,
    direction: EdgeDirectionSchema,
  }),
  z.strictObject({
    kind: z.literal('script'),
    summary: z.string(),
  }),
])

const reasonOrder = { seed: 0, feature: 1, script: 2, propagation: 3, structure: 4 } as const

export const RetrievalItemSchema = z.strictObject({
  entity: RetrievalEntitySchema,
  score: z.number(),
  reasons: z
    .array(RetrievalReasonSchema)
    .refine(
      (reasons) =>
        reasons.every(
          ({ kind }, index) =>
            index === 0 || reasonOrder[reasons[index - 1]!.kind] <= reasonOrder[kind]
        ),
      'Expected reasons in seed, feature, script, propagation, structure order'
    ),
  label: z.string().nullish(),
})

export type RetrievalEntity = z.infer<typeof RetrievalEntitySchema>
export type RetrievalReason = z.infer<typeof RetrievalReasonSchema>
export type RetrievalItem = z.infer<typeof RetrievalItemSchema>

export const FeatureErrorSchema = z.object({
  feature: FeatureSchema,
  code: z.enum([
    'unavailable',
    'failed',
    'rejected',
    'budget',
    'rate_limited',
    'declined',
    'pending',
  ]),
  message: z.string(),
  retry_after: z.number().int().optional(),
})

/** Merge successive seed groups without changing an entity's first rank or losing its evidence. */
export function mergeRetrievalItems(
  previous: readonly RetrievalItem[],
  next: readonly RetrievalItem[]
): RetrievalItem[] {
  const items = new Map(previous.map((item) => [item.entity, item]))
  for (const item of next) {
    const first = items.get(item.entity)
    if (!first) {
      items.set(item.entity, item)
      continue
    }
    // Schema parsing gives the same field order to repeated structured evidence.
    const reasons = new Map([...first.reasons, ...item.reasons].map((r) => [JSON.stringify(r), r]))
    items.set(item.entity, {
      ...first,
      label: first.label ?? item.label,
      reasons: [...reasons.values()].sort((a, b) => reasonOrder[a.kind] - reasonOrder[b.kind]),
    })
  }
  return [...items.values()]
}
