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

const NonblankStringSchema = z
  .string()
  .refine((value) => /\P{White_Space}/u.test(value), 'Expected nonblank text')
const StepIdSchema = NonblankStringSchema
const FeatureSchema = z.enum(['lexical', 'semantic'])
const EdgeDirectionSchema = z.enum(['in', 'out'])
const DirectionSchema = z.enum(['in', 'out', 'both'])
const DecisionSchema = z.enum(['rules', 'model'])
const ProfileSchema = z.number().int().positive()
const StorageSchema = z
  .number()
  .int()
  .min(-(2 ** 31))
  .max(maxDatabaseId)
// Peer 按合同去掉查询首尾空白，SDK 保留调用方传入的文本。
const QuerySchema = NonblankStringSchema
const GraphLimitSchema = z.number().int().min(1).max(100)
const RelationWeightSchema = z.number().min(-100).max(100)
// 关系内容可以是任意字符串。z.record 会丢弃名为 __proto__ 的内容，改变边权。
const RelationWeightsSchema = z.custom<Record<string, number>>((value) => {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(value).every((weight) => RelationWeightSchema.safeParse(weight).success)
  )
}, 'Expected an object with finite relation weights between -100 and 100')
const GraphInputShape = {
  from: StepIdSchema,
  seeds_limit: z.number().int().min(1).max(20).optional(),
  direction: DirectionSchema.optional(),
  relation_contents: z.array(z.string()).optional(),
  limit: GraphLimitSchema.optional(),
  max_edges: z.number().int().min(1).max(10000).optional(),
}

export const RetrievalStepSchema = z.discriminatedUnion('op', [
  z.strictObject({
    id: StepIdSchema,
    op: z.literal('seed'),
    // 缺失或不可读的实体由执行 Peer 跳过，客户端保留原始顺序。
    entities: z.array(RetrievalEntitySchema).min(1).max(100),
  }),
  z.strictObject({
    id: StepIdSchema,
    op: z.literal('feature'),
    query: QuerySchema,
    features: z
      .array(FeatureSchema)
      .min(1)
      .max(2)
      .refine((features) => new Set(features).size === features.length, 'Features must be unique'),
    limit: z.number().int().min(1).max(50).optional(),
    filters: z
      .strictObject({
        resolver: z.strictObject({ eq: NonblankStringSchema }).optional(),
        storage: z.strictObject({ eq: StorageSchema }).optional(),
      })
      .optional(),
    profile: ProfileSchema.optional(),
  }),
  z.strictObject({
    id: StepIdSchema,
    op: z.literal('propagate'),
    ...GraphInputShape,
    depth: z.number().int().min(1).max(3).optional(),
    decay: z.number().gt(0).max(1).optional(),
    relation_weights: RelationWeightsSchema.optional(),
    include_seeds: z.boolean().optional(),
    max_expansions: z.number().int().min(1).max(1000).optional(),
    min_activation: z.number().nonnegative().optional(),
    query: QuerySchema.optional(),
    similarity: z.boolean().optional(),
    profile: ProfileSchema.optional(),
    decision: DecisionSchema.optional(),
  }),
  z.strictObject({
    id: StepIdSchema,
    op: z.literal('expand'),
    ...GraphInputShape,
  }),
  z
    .strictObject({
      id: StepIdSchema,
      op: z.literal('fuse'),
      inputs: z.array(StepIdSchema).min(1).max(8),
      k: z.number().min(0).max(1000).optional(),
      weights: z.array(z.number().min(0).max(100)).optional(),
      limit: GraphLimitSchema.optional(),
    })
    .refine(({ inputs, weights }) => weights === undefined || weights.length === inputs.length, {
      message: 'Expected one weight per input',
      path: ['weights'],
    }),
  z.strictObject({
    id: StepIdSchema,
    op: z.literal('filter'),
    from: StepIdSchema,
    entity_type: z.enum(['block', 'relation']).optional(),
    resolver: NonblankStringSchema.optional(),
    storage: StorageSchema.min(1).optional(),
    exclude: z.array(RetrievalEntitySchema).optional(),
    exclude_from: z.array(StepIdSchema).optional(),
    limit: GraphLimitSchema.optional(),
  }),
])

export const RetrievalProgramSchema = z
  .strictObject({
    version: z.literal(1),
    steps: z.array(RetrievalStepSchema).min(1).max(16),
    output: StepIdSchema,
  })
  .superRefine(({ steps, output }, context) => {
    const seen = new Set<string>()
    for (const [index, step] of steps.entries()) {
      const path = ['steps', index]
      const checkReference = (id: string, field: (string | number)[]) => {
        if (!seen.has(id)) {
          context.addIssue({
            code: 'custom',
            path: [...path, ...field],
            message: 'Expected a reference to an earlier step',
          })
        }
      }
      if ('from' in step) checkReference(step.from, ['from'])
      if (step.op === 'fuse') {
        step.inputs.forEach((id, i) => checkReference(id, ['inputs', i]))
      }
      if (step.op === 'filter') {
        step.exclude_from?.forEach((id, i) => checkReference(id, ['exclude_from', i]))
      }
      if (
        step.op === 'propagate' &&
        (step.similarity || step.decision === 'model') &&
        !step.query
      ) {
        context.addIssue({
          code: 'custom',
          path: [...path, 'query'],
          message: 'Similarity and model decisions require a query',
        })
      }
      if (seen.has(step.id)) {
        context.addIssue({ code: 'custom', path: [...path, 'id'], message: 'Duplicate step ID' })
      }
      seen.add(step.id)
    }
    if (!seen.has(output)) {
      context.addIssue({ code: 'custom', path: ['output'], message: 'Unknown output step' })
    }
  })

export const RetrievalReasonSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('seed'),
    rank: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal('feature'),
    feature: FeatureSchema,
    rank: z.number().int().positive(),
    score: z.number().optional(),
    profile: ProfileSchema.optional(),
    excerpt: z.string().optional(),
    evidence: z.strictObject({ kind: z.string(), entity: RetrievalEntitySchema }).optional(),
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
])

const reasonOrder = { seed: 0, feature: 1, propagation: 2, structure: 3 } as const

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
      'Expected reasons in seed, feature, propagation, structure order'
    ),
  label: z.string().optional(),
})

const StatusSchema = z.enum(['found', 'not_found', 'limit_reached', 'failed'])

const StepSummaryShape = {
  id: StepIdSchema,
  status: StatusSchema,
  count: z.number().int().nonnegative(),
}

export const RetrievalStepSummarySchema = z.discriminatedUnion('op', [
  z.strictObject({
    ...StepSummaryShape,
    op: z.enum(['seed', 'expand', 'fuse', 'filter']),
  }),
  z.strictObject({
    ...StepSummaryShape,
    op: z.literal('feature'),
    errors: z
      .array(
        z.strictObject({
          feature: FeatureSchema,
          code: z.enum(['unavailable', 'failed']),
          message: z.string(),
        })
      )
      .optional(),
  }),
  z.strictObject({
    ...StepSummaryShape,
    op: z.literal('propagate'),
    decision: z.enum(['rules', 'model', 'rules_fallback']),
    deterministic: z.boolean(),
    similarity_missing: z.number().int().nonnegative().optional(),
  }),
])

export const RetrievalProgramResultSchema = z.strictObject({
  status: StatusSchema,
  deterministic: z.boolean(),
  items: z.array(RetrievalItemSchema),
  steps: z.array(RetrievalStepSummarySchema),
})

export type RetrievalEntity = z.infer<typeof RetrievalEntitySchema>
export type RetrievalStep = z.infer<typeof RetrievalStepSchema>
export type RetrievalProgram = z.infer<typeof RetrievalProgramSchema>
export type RetrievalReason = z.infer<typeof RetrievalReasonSchema>
export type RetrievalItem = z.infer<typeof RetrievalItemSchema>
export type RetrievalProgramResult = z.infer<typeof RetrievalProgramResultSchema>
