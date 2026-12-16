import { z } from 'zod'

const BlockEntitySchema = z.templateLiteral(['block:', z.string().min(1)])
const RelationEntitySchema = z.templateLiteral(['relation:', z.string().min(1)])
export const RetrievalEntitySchema = z.union([BlockEntitySchema, RelationEntitySchema])

const StepIdSchema = z.string().min(1)
const FeatureSchema = z.enum(['lexical', 'semantic'])
const EdgeDirectionSchema = z.enum(['in', 'out'])
const DirectionSchema = z.enum(['in', 'out', 'both'])
const DecisionSchema = z.enum(['rules', 'model'])
const ProfileSchema = z.number().int()
const StorageSchema = z.number().int()
const QuerySchema = z.string().trim().min(1)
const GraphLimitSchema = z.number().int().min(1).max(100)
const GraphInputShape = {
  from: StepIdSchema,
  seeds_limit: z.number().int().min(1).max(20).optional(),
  direction: DirectionSchema.optional(),
  relation_contents: z.array(z.string()).optional(),
  limit: GraphLimitSchema.optional(),
}

export const RetrievalStepSchema = z.discriminatedUnion('op', [
  z.object({
    id: StepIdSchema,
    op: z.literal('seed'),
    // 缺失或不可读的实体由执行 Peer 跳过，客户端保留原始顺序。
    entities: z.array(RetrievalEntitySchema),
  }),
  z.object({
    id: StepIdSchema,
    op: z.literal('feature'),
    query: QuerySchema,
    features: z
      .array(FeatureSchema)
      .min(1)
      .refine((features) => new Set(features).size === features.length, 'Features must be unique'),
    limit: z.number().int().min(1).max(50).optional(),
    filters: z
      .object({
        resolver: z.object({ eq: z.string() }).optional(),
        storage: z.object({ eq: StorageSchema }).optional(),
      })
      .optional(),
    profile: ProfileSchema.optional(),
  }),
  z.object({
    id: StepIdSchema,
    op: z.literal('propagate'),
    ...GraphInputShape,
    depth: z.number().int().min(1).max(3).optional(),
    decay: z.number().gt(0).max(1).optional(),
    relation_weights: z.record(z.string(), z.number()).optional(),
    include_seeds: z.boolean().optional(),
    max_expansions: z.number().int().min(1).max(1000).optional(),
    min_activation: z.number().nonnegative().optional(),
    query: QuerySchema.optional(),
    similarity: z.boolean().optional(),
    profile: ProfileSchema.optional(),
    decision: DecisionSchema.optional(),
    max_model_calls: z.number().int().min(1).max(32).optional(),
  }),
  z.object({
    id: StepIdSchema,
    op: z.literal('expand'),
    ...GraphInputShape,
  }),
  z
    .object({
      id: StepIdSchema,
      op: z.literal('fuse'),
      inputs: z.array(StepIdSchema).min(1),
      k: z.number().nonnegative().optional(),
      weights: z.array(z.number().nonnegative()).optional(),
      limit: GraphLimitSchema.optional(),
    })
    .refine(({ inputs, weights }) => weights === undefined || weights.length === inputs.length, {
      message: 'Expected one weight per input',
      path: ['weights'],
    }),
  z.object({
    id: StepIdSchema,
    op: z.literal('filter'),
    from: StepIdSchema,
    entity_type: z.enum(['block', 'relation']).optional(),
    resolver: z.string().optional(),
    storage: StorageSchema.optional(),
    exclude: z.array(RetrievalEntitySchema).optional(),
    exclude_from: z.array(StepIdSchema).optional(),
    limit: GraphLimitSchema.optional(),
  }),
])

export const RetrievalProgramSchema = z
  .object({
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
  z.object({
    kind: z.literal('seed'),
    rank: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('feature'),
    feature: FeatureSchema,
    rank: z.number().int().positive(),
    score: z.number().optional(),
    profile: ProfileSchema.optional(),
    excerpt: z.string().optional(),
    evidence: z.object({ kind: z.string(), entity: RetrievalEntitySchema }).optional(),
  }),
  z.object({
    kind: z.literal('propagation'),
    seed: BlockEntitySchema,
    blocks: z.array(BlockEntitySchema),
    relations: z.array(RelationEntitySchema),
    contribution: z.number().nonnegative(),
  }),
  z.object({
    kind: z.literal('structure'),
    from: BlockEntitySchema,
    relation: RelationEntitySchema,
    direction: EdgeDirectionSchema,
  }),
])

export const RetrievalItemSchema = z.object({
  entity: RetrievalEntitySchema,
  score: z.number(),
  reasons: z.array(RetrievalReasonSchema),
  label: z.string().optional(),
})

const StatusSchema = z.enum(['found', 'not_found', 'limit_reached', 'failed'])

export const RetrievalStepSummarySchema = z.object({
  id: StepIdSchema,
  op: z.enum(['seed', 'feature', 'propagate', 'expand', 'fuse', 'filter']),
  status: StatusSchema,
  count: z.number().int().nonnegative(),
  decision: z.enum(['rules', 'model', 'rules_fallback']).optional(),
  deterministic: z.boolean().optional(),
  model_calls: z.number().int().nonnegative().optional(),
  similarity_missing: z.number().int().nonnegative().optional(),
  errors: z
    .array(
      z.object({
        feature: FeatureSchema,
        code: z.string(),
        message: z.string(),
      })
    )
    .optional(),
})

export const RetrievalProgramResultSchema = z.object({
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
