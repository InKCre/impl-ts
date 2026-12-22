import { z } from 'zod'
import { JsonValueSchema } from '../peer/contracts'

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

const FeatureSchema = z.enum(['lexical', 'semantic'])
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
    evidence: z.strictObject({ kind: z.string(), entity: RetrievalEntitySchema }).nullish(),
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
        reasons.filter(({ kind }) => kind === 'propagation' || kind === 'structure').length <= 8,
      'Expected at most eight graph reasons'
    )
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

export const RetrievalProgramRequestSchema = z.strictObject({
  script: z
    .string()
    .min(1)
    .refine((script) => Array.from(script).length <= 32768, 'Expected at most 32768 characters'),
  /** Continue the latest state of this session. Its ID remains unchanged. */
  session: z.uuid().nullish(),
})

export const RetrievalProgramErrorSchema = z.strictObject({
  kind: z.enum(['preflight', 'runtime', 'limit', 'session_expired', 'session_conflict']),
  message: z.string(),
  line: z.number().int().nullish(),
  column: z.number().int().nullish(),
  limit: z.string().nullish(),
})

export const RetrievalProgramResultSchema = z.strictObject({
  items: z.array(RetrievalItemSchema).nullable().default(null),
  value: JsonValueSchema.default(null),
  /** Stable ID assigned on the first successful turn. */
  session: z.uuid(),
  diagnostics: z.array(RetrievalProgramErrorSchema).default([]),
})

export type RetrievalEntity = z.infer<typeof RetrievalEntitySchema>
export type RetrievalReason = z.infer<typeof RetrievalReasonSchema>
export type RetrievalItem = z.infer<typeof RetrievalItemSchema>
export type RetrievalProgramRequest = z.infer<typeof RetrievalProgramRequestSchema>
export type RetrievalProgramResult = z.infer<typeof RetrievalProgramResultSchema>
export type RetrievalProgramErrorDetails = z.infer<typeof RetrievalProgramErrorSchema>
