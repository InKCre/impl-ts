import {
  Block,
  FeatureRetrievalManager,
  LexicalEvidenceSchema,
  Relation,
  type FeatureQuery,
  type LexicalRecallMatch,
  type PeerRef,
  type RetrievalEntity,
} from '@inkcre/core'
import type { LexicalPage, SearchPosition } from './recall-pages'

async function page(request: FeatureQuery, peer?: PeerRef) {
  const result = await FeatureRetrievalManager.retrieve(request, peer)
  if (result.status === 'failed') throw new Error(result.errors?.[0]?.message ?? 'Search failed')
  return result
}

function id(entity: RetrievalEntity) {
  return Number(entity.split(':')[1])
}

export async function lexicalHits(
  request: { query: string; cursor?: string; evidence_for?: number; target?: 'block' },
  peer?: PeerRef
) {
  const result = await page({ ...request, features: ['lexical'] }, peer)
  const groups = result.items.map((item) => {
    const matches = item.reasons.map((reason): LexicalRecallMatch => {
      if (
        reason.kind !== 'feature' ||
        reason.feature !== 'lexical' ||
        !reason.evidence ||
        !('resolver' in reason.evidence) ||
        !reason.evidence.resolver ||
        reason.score == null
      )
        throw new Error('Missing lexical evidence')
      const evidence = reason.evidence
      return {
        block: { id: id(evidence.entity), resolver: reason.evidence.resolver },
        label: evidence.label ?? item.label ?? '',
        excerpt: reason.excerpt ?? '',
        evidence: LexicalEvidenceSchema.parse(evidence.kind),
        rank: reason.score,
      }
    })
    const first = item.reasons[0]
    if (first?.kind !== 'feature') throw new Error('Missing lexical match')
    return {
      id: id(item.entity),
      label: item.label ?? '',
      matches,
      matches_total: first.matches_total ?? undefined,
    }
  })
  return { peer: result.peer, next_cursor: result.next_cursor, groups }
}

export async function readPathBlocks(request: { query: string; cursor?: string }, peer?: PeerRef) {
  const { groups, ...metadata } = await lexicalHits({ ...request, target: 'block' }, peer)
  return { ...metadata, matches: groups.flatMap((group) => group.matches) }
}

// Resolve full records in batches and preserve ranking even when the database
// returns a different order or an entity disappears after retrieval.
export async function readLexicalPage(
  request: { query: string; cursor?: string },
  peer?: PeerRef
): Promise<LexicalPage> {
  const { groups, ...metadata } = await lexicalHits(request, peer)
  const blocks = new Map(
    (await Block.getMany(groups.map((group) => group.id))).map((block) => [block.id, block])
  )
  return {
    ...metadata,
    groups: groups.flatMap(({ id, ...group }) => {
      const block = blocks.get(id)
      return block ? [{ ...group, block }] : []
    }),
  }
}

export type SemanticMatch =
  | { type: 'block'; entity: Block; score: number }
  | { type: 'relation'; entity: Relation; score: number }

export async function readSemanticPage(query: string, position?: SearchPosition) {
  const result = await page(
    { features: ['semantic'], query, ...(position && { cursor: position.cursor }) },
    position?.peer
  )
  const ids = (kind: string) =>
    result.items.flatMap((item) => (item.entity.startsWith(kind) ? [id(item.entity)] : []))
  const [blocks, relations] = await Promise.all([
    Block.getMany(ids('block:')),
    Relation.getMany(ids('relation:')),
  ])
  const byBlock = new Map(blocks.map((block) => [block.id, block]))
  const byRelation = new Map(relations.map((relation) => [relation.id, relation]))
  const matches: SemanticMatch[] = []
  for (const item of result.items) {
    const reason = item.reasons.find((r) => r.kind === 'feature' && r.feature === 'semantic')
    if (reason?.kind !== 'feature' || reason.score == null)
      throw new Error('Missing semantic score')
    if (item.entity.startsWith('block:')) {
      const entity = byBlock.get(id(item.entity))
      if (entity) matches.push({ type: 'block', entity, score: reason.score })
    } else {
      const entity = byRelation.get(id(item.entity))
      if (entity) matches.push({ type: 'relation', entity, score: reason.score })
    }
  }
  return { matches, next_cursor: result.next_cursor, peer: result.peer }
}
