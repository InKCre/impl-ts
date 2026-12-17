import { MarkerType, type Edge, type Node } from '@vue-flow/core'
import type { Block, Relation, Resolver } from '@inkcre/core'

export type BlockPreview =
  | { previewStatus: 'loading' | 'error' }
  | { previewStatus: 'success'; resolver: Resolver; solvedContent: unknown }

export type BlockNodeData = BlockPreview & {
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

export function blockNode(block: Block, position = { x: 0, y: 0 }): BlockNode {
  return {
    id: String(block.id),
    type: 'block',
    position,
    draggable: true,
    data: { block, previewStatus: 'loading', focal: false, muted: false },
  }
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
