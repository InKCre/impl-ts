import {
  CapabilityDelegationUnavailable,
  LexicalRetrievalManager,
  RetrievalProgramManager,
  createFeatureRetrievalProgram,
  createGraphRecallProgram,
  type CompactLexicalRecallResult,
  type RetrievalEntity,
  type RetrievalItem,
  type RetrievalProgramResult,
} from '@inkcre/core'

export type RecallSearchResult = CompactLexicalRecallResult | RetrievalProgramResult
export type RecallLabels = ReadonlyMap<RetrievalEntity, string>

export async function retrieveRecall(query: string, hybrid = true): Promise<RecallSearchResult> {
  if (hybrid) {
    try {
      const result = await RetrievalProgramManager.run(createGraphRecallProgram(query))
      if (hasCompleteResults(result)) return result

      const lexical = await RetrievalProgramManager.run(
        createFeatureRetrievalProgram(query, ['lexical'])
      )
      if (hasCompleteResults(lexical)) return lexical
    } catch (error) {
      if (!(error instanceof CapabilityDelegationUnavailable)) throw error
    }
  }
  return LexicalRetrievalManager.retrieveCompactRecall({ query, limit: 20 })
}

function hasCompleteResults(result: RetrievalProgramResult): boolean {
  return (
    result.status !== 'failed' &&
    !result.steps.some(
      (step) => step.status === 'failed' || (step.op === 'feature' && Boolean(step.errors?.length))
    )
  )
}

export function recallLabels(items: RetrievalItem[]): RecallLabels {
  return new Map(items.flatMap(({ entity, label }) => (label ? [[entity, label]] : [])))
}

export function recallEntityId(entity: RetrievalEntity): number | null {
  const id = entity.slice(entity.indexOf(':') + 1)
  if (!/^\d+$/.test(id)) return null
  const parsed = Number(id)
  return Number.isSafeInteger(parsed) ? parsed : null
}
