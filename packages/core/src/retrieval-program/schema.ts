import { z } from 'zod'
import { JsonValueSchema } from '../peer/contracts'

import { RetrievalItemSchema, FeatureErrorSchema } from '../retrieval'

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
  feature_error: FeatureErrorSchema.nullish(),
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

export type RetrievalProgramRequest = z.infer<typeof RetrievalProgramRequestSchema>
export type RetrievalProgramResult = z.infer<typeof RetrievalProgramResultSchema>
export type RetrievalProgramErrorDetails = z.infer<typeof RetrievalProgramErrorSchema>
