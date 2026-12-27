import { z } from 'zod'
import {
  CapabilityDelegationUnavailable,
  LexicalRetrievalManager,
  RetrievalProgramManager,
  PAGED_RETRIEVAL_PROGRAM_CAPABILITY,
  RetrievalItemSchema,
  type PeerRef,
  type RetrievalEntity,
  type RetrievalItem,
  type RetrievalProgramResult,
} from '@inkcre/core'
import {
  createGraphRecallScript,
  createPagedGraphRecallScript,
  NEIGHBOR_COUNT,
  SEED_COUNT,
  type GraphPosition,
} from './graph-recall-script'
import { searchPosition, type LexicalPage, type SearchPosition } from './recall-pages'

type GraphContinuation = GraphPosition & { peer: PeerRef }
export type RecallPosition = GraphContinuation | (SearchPosition & { kind: 'targets' | 'matches' })
export type RecallSearchResult =
  | LexicalPage
  | (RetrievalProgramResult & { next?: GraphContinuation })
export function partialFeature(result?: RetrievalProgramResult | null) {
  return result?.diagnostics.find((diagnostic) => diagnostic.feature_error)?.feature_error?.feature
}

export type RecallLabels = ReadonlyMap<RetrievalEntity, string>

const GraphPage = z.object({
  items: z.array(RetrievalItemSchema),
  more_seeds: z.boolean(),
  more_neighbors: z.boolean(),
})

export function recallPosition(page: RecallSearchResult): RecallPosition | null {
  if ('items' in page) return page.next ?? null
  const position = searchPosition(page)
  return position && { kind: 'groups' in page ? 'targets' : 'matches', ...position }
}

export async function retrieveGraphRecall(
  query: string,
  position?: GraphContinuation
): Promise<RecallSearchResult> {
  try {
    const { peer, result } = await RetrievalProgramManager.runWithPeer(
      { script: createPagedGraphRecallScript(query, position) },
      position?.peer,
      PAGED_RETRIEVAL_PROGRAM_CAPABILITY
    )
    const { items, more_neighbors, more_seeds } = GraphPage.parse(result.value)
    const { seed, neighbor } = position ?? { seed: 0, neighbor: 0 }
    const next: GraphContinuation | undefined = more_neighbors
      ? { kind: 'graph', peer, seed, neighbor: neighbor + NEIGHBOR_COUNT }
      : more_seeds
        ? { kind: 'graph', peer, seed: seed + SEED_COUNT, neighbor: 0 }
        : undefined
    return { ...result, value: null, items, next }
  } catch (error) {
    // Never switch rankings or retry an executed script during continuation.
    if (position || !(error instanceof CapabilityDelegationUnavailable)) throw error
  }
  try {
    return await RetrievalProgramManager.run({ script: createGraphRecallScript(query) })
  } catch (error) {
    if (!(error instanceof CapabilityDelegationUnavailable)) throw error
  }
  return LexicalRetrievalManager.retrieveCompactRecall({ query })
}

export async function continueRecall(
  query: string,
  position: RecallPosition
): Promise<RecallSearchResult> {
  if (position.kind === 'graph') return retrieveGraphRecall(query, position)
  const request = { query, cursor: position.cursor }
  return position.kind === 'targets'
    ? LexicalRetrievalManager.retrieveCompactRecall(request, position.peer)
    : LexicalRetrievalManager.retrieve(request, position.peer)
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
