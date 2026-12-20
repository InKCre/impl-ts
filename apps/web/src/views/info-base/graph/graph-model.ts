import { MarkerType, type Edge, type Node } from '@vue-flow/core'
import type { Block, Relation } from '@inkcre/core'

export interface BlockNodeData {
  relations: Relation[]
  block: Block
  focal: boolean
  muted: boolean
}

export interface RelationEdgeData {
  relation: Relation
  focal: boolean
  muted: boolean
}

export type BlockNode = Node<BlockNodeData, Record<string, never>, 'block'> & {
  data: BlockNodeData
}
export type RelationEdge = Edge<RelationEdgeData> & { data: RelationEdgeData }

export function blockNodes(
  blocks: Block[],
  relations: Relation[],
  positions?: Map<string, { x: number; y: number }>
): BlockNode[] {
  const incident = new Map<number, Relation[]>(blocks.map((block) => [block.id, []]))
  for (const relation of relations) {
    incident.get(relation.from_)?.push(relation)
    incident.get(relation.to_)?.push(relation)
  }
  return blocks.map((block) => ({
    id: String(block.id),
    type: 'block',
    position: positions?.get(String(block.id)) ?? { x: 0, y: 0 },
    draggable: true,
    data: { block, relations: incident.get(block.id)!, focal: false, muted: false },
  }))
}

export function relationEdge(relation: Relation): RelationEdge {
  return {
    id: String(relation.id),
    type: 'relation',
    source: String(relation.from_),
    target: String(relation.to_),
    markerEnd: MarkerType.ArrowClosed,
    data: { relation, focal: false, muted: false },
  }
}
