import { z } from 'zod'
import {
  RetrievalProgramManager,
  RetrievalItemSchema,
  type PeerRef,
  type RetrievalEntity,
  type RetrievalItem,
  type RetrievalProgramResult,
} from '@inkcre/core'
import {
  createPagedGraphRecallScript,
  NEIGHBOR_COUNT,
  SEED_COUNT,
  type GraphPosition,
} from './graph-recall-script'
import { readLexicalPage } from './feature-pages'
import { searchPosition, type LexicalPage, type SearchPosition } from './recall-pages'

export type GraphContinuation = GraphPosition & { peer: PeerRef }
export type RecallPosition = GraphContinuation | (SearchPosition & { kind: 'lexical' })
export type GraphRecallResult = RetrievalProgramResult & { next?: GraphContinuation }
export type RecallSearchResult = LexicalPage | GraphRecallResult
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
  return position && { kind: 'lexical', ...position }
}

export async function retrieveGraphRecall(
  query: string,
  position?: GraphContinuation
): Promise<GraphRecallResult> {
  const { peer, result } = await RetrievalProgramManager.runWithPeer(
    { script: createPagedGraphRecallScript(query, position) },
    position?.peer
  )
  const { items, more_neighbors, more_seeds } = GraphPage.parse(result.value)
  const { seed, neighbor } = position ?? { seed: 0, neighbor: 0 }
  const next: GraphContinuation | undefined = more_neighbors
    ? { kind: 'graph', peer, seed, neighbor: neighbor + NEIGHBOR_COUNT }
    : more_seeds
      ? { kind: 'graph', peer, seed: seed + SEED_COUNT, neighbor: 0 }
      : undefined
  return { ...result, value: null, items, next }
}

export async function continueRecall(
  query: string,
  position: RecallPosition
): Promise<RecallSearchResult> {
  if (position.kind === 'graph') return retrieveGraphRecall(query, position)
  return readLexicalPage({ query, cursor: position.cursor }, position.peer)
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
