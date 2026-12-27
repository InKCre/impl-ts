import { z } from 'zod'

import { takePage } from '../base/pagination'
import { Block, BlockRefZ, type BlockRef } from '../info-base/block'
import { Relation, RelationRefZ, type RelationRef } from '../info-base/relation'
import { zinstance } from '../utils'

export const GraphDirectionSchema = z.enum(['in', 'out', 'both'])
export type GraphDirection = z.infer<typeof GraphDirectionSchema>

export const GraphModelSchema = z.object({
  blocks: z.array(zinstance<Block>(Block)),
  relations: z.array(zinstance<Relation>(Relation)),
})
export interface GraphModel {
  blocks: Block[]
  relations: Relation[]
}

export const BlockNeighborhoodSchema = z.object({
  focal_block: BlockRefZ,
  graph: GraphModelSchema,
  next_cursor: RelationRefZ.nullable(),
})
export interface BlockNeighborhood {
  focal_block: BlockRef
  graph: GraphModel
  next_cursor: RelationRef | null
}

export const RelationNeighborhoodSchema = z.object({
  focal_relation: RelationRefZ,
  graph: GraphModelSchema,
})
export interface RelationNeighborhood {
  focal_relation: RelationRef
  graph: GraphModel
}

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
export type PathResult =
  | { status: 'found'; graph: GraphModel; block_path: BlockRef[]; relation_path: RelationRef[] }
  | { status: 'not_found' }
  | { status: 'limit_reached' }

const DEFAULT_NEIGHBORHOOD_LIMIT = 20
const MAX_NEIGHBORHOOD_LIMIT = 100
const DEFAULT_MAX_HOPS = 4
const MAX_MAX_HOPS = 8
const DEFAULT_MAX_EXPLORED_BLOCKS = 1000
const MAX_MAX_EXPLORED_BLOCKS = 10000
const FRONTIER_QUERY_SIZE = 200
const FRONTIER_RELATION_PAGE_SIZE = 500

type PathStep = { depth: number; via?: { block: BlockRef; relation: Relation } }
type PathSide = { frontier: Set<BlockRef>; steps: Map<BlockRef, PathStep> }
type Endpoint = 'from_' | 'to_'

function pathSide(origin: BlockRef): PathSide {
  return { frontier: new Set([origin]), steps: new Map([[origin, { depth: 0 }]]) }
}

function endpoints(direction: GraphDirection, reverse = false): Endpoint[] {
  if (direction === 'out') return [reverse ? 'to_' : 'from_']
  if (direction === 'in') return [reverse ? 'from_' : 'to_']
  return ['from_', 'to_']
}

async function relationPage(
  blockIds: readonly BlockRef[],
  sides: readonly Endpoint[],
  contents: readonly string[],
  limit: number,
  cursor?: RelationRef
) {
  const requests = sides.map((endpoint) =>
    Relation.getEndpointPage({ blockIds, endpoint, contents, limit: limit + 1, cursor })
  )
  const rows = (await Promise.all(requests)).flat()
  const distinct = new Map(rows.map((row) => [row.id, row]))
  return takePage(
    [...distinct.values()].sort((a, b) => b.id - a.id),
    limit,
    (row) => row.id
  )
}

/** Read both directions concurrently but visit one side at a time for stable path ties. */
async function* frontierPages(frontier: Set<BlockRef>, sides: Endpoint[], contents: string[]) {
  const blocks = [...frontier]
  for (let offset = 0; offset < blocks.length; offset += FRONTIER_QUERY_SIZE) {
    const chunk = blocks.slice(offset, offset + FRONTIER_QUERY_SIZE)
    const heads = await Promise.all(
      sides.map(async (endpoint) => {
        const read = (cursor?: RelationRef) =>
          relationPage(chunk, [endpoint], contents, FRONTIER_RELATION_PAGE_SIZE, cursor)
        return { endpoint, read, first: await read() }
      })
    )
    for (const { endpoint, read, first } of heads) {
      const other: Endpoint = endpoint === 'from_' ? 'to_' : 'from_'
      let page = first
      for (;;) {
        yield { endpoint, other, relations: page.items }
        if (page.nextCursor === null) break
        page = await read(page.nextCursor)
      }
    }
  }
}

/** 结构型图检索提供邻域和路径。传导由检索程序的 propagate 步骤执行。 */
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
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_NEIGHBORHOOD_LIMIT) {
      throw new RangeError(`limit must be between 1 and ${MAX_NEIGHBORHOOD_LIMIT}`)
    }
    const focal = await Block.find(focalBlock)
    if (!focal) return null
    const { items: visiblePage, nextCursor } = await relationPage(
      [focalBlock],
      endpoints(direction),
      [...(options.contents ?? [])],
      limit,
      options.cursor
    )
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
      next_cursor: nextCursor,
    }) as BlockNeighborhood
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
    }) as RelationNeighborhood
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
    const contents = [...new Set(options.contents ?? [])]
    const maxHops = options.maxHops ?? DEFAULT_MAX_HOPS
    const maxExplored = options.maxExploredBlocks ?? DEFAULT_MAX_EXPLORED_BLOCKS
    if (!Number.isInteger(maxHops) || maxHops < 0 || maxHops > MAX_MAX_HOPS) {
      throw new RangeError(`maxHops must be between 0 and ${MAX_MAX_HOPS}`)
    }
    if (
      !Number.isInteger(maxExplored) ||
      maxExplored < 1 ||
      maxExplored > MAX_MAX_EXPLORED_BLOCKS
    ) {
      throw new RangeError(`maxExploredBlocks must be between 1 and ${MAX_MAX_EXPLORED_BLOCKS}`)
    }
    const terminalBlocks = await Block.getMany([fromBlock, toBlock])
    if (new Set(terminalBlocks.map((block) => block.id)).size !== (fromBlock === toBlock ? 1 : 2)) {
      return { status: 'not_found' }
    }
    if (fromBlock === toBlock) {
      return PathFoundSchema.parse({
        status: 'found',
        graph: { blocks: terminalBlocks, relations: [] },
        block_path: [fromBlock],
        relation_path: [],
      }) as PathResult
    }

    const forward = pathSide(fromBlock)
    const backward = pathSide(toBlock)
    const explored = new Set([fromBlock, toBlock])
    if (explored.size > maxExplored) return { status: 'limit_reached' }

    // Each iteration expands exactly one complete depth level.
    for (let depth = 0; forward.frontier.size && backward.frontier.size; depth++) {
      if (depth >= maxHops) return { status: 'limit_reached' }
      const reverse = forward.frontier.size > backward.frontier.size
      const own = reverse ? backward : forward
      const other = reverse ? forward : backward
      const pages = frontierPages(own.frontier, endpoints(direction, reverse), contents)
      const next = new Set<BlockRef>()
      let meeting: BlockRef | null = null
      let bestHops = Number.POSITIVE_INFINITY

      for await (const page of pages) {
        for (const relation of page.relations) {
          const block = relation[page.endpoint]
          const neighbor = relation[page.other]
          // Parallel edges spend one Block of the budget. Keep only the first proof.
          if (own.steps.has(neighbor)) continue
          explored.add(neighbor)
          if (explored.size > maxExplored) return { status: 'limit_reached' }
          const distance = own.steps.get(block)!.depth + 1
          own.steps.set(neighbor, { depth: distance, via: { block, relation } })
          next.add(neighbor)
          const opposite = other.steps.get(neighbor)
          if (opposite && distance + opposite.depth < bestHops) {
            bestHops = distance + opposite.depth
            meeting = neighbor
          }
        }
      }
      if (meeting !== null) {
        return this.assemblePath({
          fromBlock,
          toBlock,
          meeting,
          forwardSteps: forward.steps,
          backwardSteps: backward.steps,
        })
      }
      own.frontier = next
    }
    return { status: 'not_found' }
  }

  private static async assemblePath(options: {
    fromBlock: BlockRef
    toBlock: BlockRef
    meeting: BlockRef
    forwardSteps: Map<BlockRef, PathStep>
    backwardSteps: Map<BlockRef, PathStep>
  }): Promise<PathResult> {
    const blockPath = [options.meeting]
    const relations: Relation[] = []
    let current = options.meeting
    while (current !== options.fromBlock) {
      const step = options.forwardSteps.get(current)?.via
      if (!step) throw new Error('Path reconstruction lost its parent.')
      current = step.block
      blockPath.push(current)
      relations.push(step.relation)
    }
    blockPath.reverse()
    relations.reverse()
    current = options.meeting
    while (current !== options.toBlock) {
      const step = options.backwardSteps.get(current)?.via
      if (!step) throw new Error('Path reconstruction lost its next step.')
      current = step.block
      blockPath.push(current)
      relations.push(step.relation)
    }
    const blocks = await Block.getMany(blockPath)
    if (blocks.length !== new Set(blockPath).size) {
      return { status: 'not_found' }
    }
    return PathFoundSchema.parse({
      status: 'found',
      graph: { blocks, relations },
      block_path: blockPath,
      relation_path: relations.map((relation) => relation.id),
    }) as PathResult
  }
}
