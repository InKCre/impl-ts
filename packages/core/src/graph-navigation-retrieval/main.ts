import { z } from 'zod'

import { Block, BlockRefZ, type BlockRef } from '../info-base/block'
import { Relation, RelationRefZ, type RelationRef } from '../info-base/relation'
import { zinstance } from '../utils'

export const GraphDirectionSchema = z.enum(['in', 'out', 'both'])
export type GraphDirection = z.infer<typeof GraphDirectionSchema>

export const GraphModelSchema = z.object({
  blocks: z.array(zinstance<Block>(Block)),
  relations: z.array(zinstance<Relation>(Relation)),
})
export type GraphModel = z.infer<typeof GraphModelSchema>

export const BlockNeighborhoodSchema = z.object({
  focal_block: BlockRefZ,
  graph: GraphModelSchema,
  next_cursor: RelationRefZ.nullable(),
})
export type BlockNeighborhood = z.infer<typeof BlockNeighborhoodSchema>

export const RelationNeighborhoodSchema = z.object({
  focal_relation: RelationRefZ,
  graph: GraphModelSchema,
})
export type RelationNeighborhood = z.infer<typeof RelationNeighborhoodSchema>

export const PathFoundSchema = z.object({
  status: z.literal('found'),
  graph: GraphModelSchema,
  block_path: z.array(BlockRefZ),
  relation_path: z.array(RelationRefZ),
})
export const PathNotFoundSchema = z.object({ status: z.literal('not_found') })
export const PathLimitReachedSchema = z.object({ status: z.literal('limit_reached') })
export const PathResultSchema = z.discriminatedUnion('status', [
  PathFoundSchema,
  PathNotFoundSchema,
  PathLimitReachedSchema,
])
export type PathResult = z.infer<typeof PathResultSchema>

const DEFAULT_NEIGHBORHOOD_LIMIT = 20
const MAX_NEIGHBORHOOD_LIMIT = 100
const DEFAULT_MAX_HOPS = 4
const MAX_MAX_HOPS = 8
const DEFAULT_MAX_EXPLORED_BLOCKS = 1000
const MAX_MAX_EXPLORED_BLOCKS = 10000
const FRONTIER_QUERY_SIZE = 200

const endpoints = {
  out: ['from_'],
  in: ['to_'],
  both: ['from_', 'to_'],
} as const
const opposite = { out: 'in', in: 'out', both: 'both' } as const

async function edges(
  direction: GraphDirection,
  options: Omit<Parameters<typeof Relation.getEndpointPage>[0], 'endpoint'>
) {
  const pages = await Promise.all(
    endpoints[direction].map((endpoint) => Relation.getEndpointPage({ ...options, endpoint }))
  )
  return [...new Map(pages.flat().map((edge) => [edge.id, edge])).values()]
}

type Visit = { depth: number; parent?: { block: BlockRef; edge: Relation } }

function searchFrom(start: BlockRef, direction: GraphDirection) {
  return {
    direction,
    level: 0,
    frontier: [start],
    visits: new Map<BlockRef, Visit>([[start, { depth: 0 }]]),
  }
}

type Search = ReturnType<typeof searchFrom>

async function advance(side: Search, other: Search, contents: string[], maxHops: number) {
  const frontier = side.frontier
  side.frontier = []
  side.level++
  let meeting: BlockRef | undefined
  let bestDepth = Infinity

  // Finish the entire level before checking the shared budget or choosing a path.
  for (let offset = 0; offset < frontier.length; offset += FRONTIER_QUERY_SIZE) {
    const blockIds = new Set(frontier.slice(offset, offset + FRONTIER_QUERY_SIZE))
    const relations = await edges(side.direction, {
      blockIds,
      contents,
      limit: MAX_MAX_EXPLORED_BLOCKS,
    })
    for (const edge of relations) {
      for (const endpoint of endpoints[side.direction]) {
        const block = edge[endpoint]
        const next = endpoint === 'from_' ? edge.to_ : edge.from_
        if (!blockIds.has(block) || side.visits.has(next)) continue
        side.visits.set(next, { depth: side.level, parent: { block, edge } })
        side.frontier.push(next)
        const seen = other.visits.get(next)
        if (seen && seen.depth < bestDepth && side.level + seen.depth <= maxHops) {
          bestDepth = seen.depth
          meeting = next
        }
      }
    }
  }
  return meeting
}

function trace(visits: Map<BlockRef, Visit>, meeting: BlockRef) {
  const blocks: BlockRef[] = []
  const relations: Relation[] = []
  let parent = visits.get(meeting)?.parent
  while (parent) {
    blocks.push(parent.block)
    relations.push(parent.edge)
    parent = visits.get(parent.block)?.parent
  }
  return { blocks, relations }
}

export class GraphNavigationRetrievalManager {
  static getRandomBlock(): Promise<Block | null> {
    return Block.getRandom()
  }

  static async getBlockNeighborhood(
    focalBlock: BlockRef,
    options: {
      direction?: GraphDirection
      contents?: Iterable<string>
      limit?: number
      cursor?: RelationRef
    } = {}
  ): Promise<BlockNeighborhood | null> {
    const direction = options.direction ?? 'both'
    const limit = options.limit ?? DEFAULT_NEIGHBORHOOD_LIMIT
    if (limit < 1 || limit > MAX_NEIGHBORHOOD_LIMIT) {
      throw new RangeError(`limit must be between 1 and ${MAX_NEIGHBORHOOD_LIMIT}`)
    }
    const focal = await Block.find(focalBlock)
    if (!focal) return null
    const page = await edges(direction, {
      blockIds: [focalBlock],
      contents: [...new Set(options.contents)],
      cursor: options.cursor,
      limit: limit + 1,
    })
    const visiblePage = page.sort((a, b) => b.id - a.id).slice(0, limit)
    const blocks = await Block.getMany([
      focalBlock,
      ...visiblePage.flatMap((relation) => [relation.from_, relation.to_]),
    ])
    const blockIds = new Set(blocks.map((block) => block.id))
    const relations = visiblePage.filter(
      (relation) => blockIds.has(relation.from_) && blockIds.has(relation.to_)
    )
    return BlockNeighborhoodSchema.parse({
      focal_block: focalBlock,
      graph: { blocks, relations },
      next_cursor: page.length > limit ? (visiblePage.at(-1)?.id ?? null) : null,
    })
  }

  static async getRelationNeighborhood(
    focalRelation: RelationRef
  ): Promise<RelationNeighborhood | null> {
    const relation = await Relation.find(focalRelation)
    if (!relation) return null
    const blocks = await Block.getMany([relation.from_, relation.to_])
    if (new Set(blocks.map((block) => block.id)).size !== 2) return null
    return RelationNeighborhoodSchema.parse({
      focal_relation: focalRelation,
      graph: { blocks, relations: [relation] },
    })
  }

  static async findPath(
    fromBlock: BlockRef,
    toBlock: BlockRef,
    options: {
      direction?: GraphDirection
      contents?: Iterable<string>
      maxHops?: number
      maxExploredBlocks?: number
    } = {}
  ): Promise<PathResult> {
    const direction = options.direction ?? 'both'
    const contents = [...new Set(options.contents)]
    const maxHops = options.maxHops ?? DEFAULT_MAX_HOPS
    const maxExplored = options.maxExploredBlocks ?? DEFAULT_MAX_EXPLORED_BLOCKS
    if (maxHops < 0 || maxHops > MAX_MAX_HOPS) {
      throw new RangeError(`maxHops must be between 0 and ${MAX_MAX_HOPS}`)
    }
    if (maxExplored < 1 || maxExplored > MAX_MAX_EXPLORED_BLOCKS) {
      throw new RangeError(`maxExploredBlocks must be between 1 and ${MAX_MAX_EXPLORED_BLOCKS}`)
    }
    const initial = await Block.getMany([fromBlock, toBlock])
    if (initial.length !== (fromBlock === toBlock ? 1 : 2)) {
      return { status: 'not_found' }
    }
    if (fromBlock === toBlock) {
      return PathFoundSchema.parse({
        status: 'found',
        graph: { blocks: initial, relations: [] },
        block_path: [fromBlock],
        relation_path: [],
      })
    }

    const forward = searchFrom(fromBlock, direction)
    const backward = searchFrom(toBlock, opposite[direction])
    while (forward.frontier.length && backward.frontier.length) {
      if (forward.level + backward.level >= maxHops) return { status: 'limit_reached' }
      const [side, other] =
        forward.frontier.length <= backward.frontier.length
          ? ([forward, backward] as const)
          : ([backward, forward] as const)
      const meeting = await advance(side, other, contents, maxHops)
      if (new Set([...forward.visits.keys(), ...backward.visits.keys()]).size > maxExplored)
        return { status: 'limit_reached' }
      if (meeting === undefined) continue

      const left = trace(forward.visits, meeting)
      const right = trace(backward.visits, meeting)
      const blockPath = [...left.blocks.reverse(), meeting, ...right.blocks]
      const relations = [...left.relations.reverse(), ...right.relations]
      const blocks = await Block.getMany(blockPath)
      if (blocks.length !== blockPath.length) return { status: 'not_found' }
      return PathFoundSchema.parse({
        status: 'found',
        graph: { blocks, relations },
        block_path: blockPath,
        relation_path: relations.map((edge) => edge.id),
      })
    }
    return { status: 'not_found' }
  }
}
