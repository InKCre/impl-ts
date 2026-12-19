import dagre from '@dagrejs/dagre'
import {
  forceSimulation,
  forceManyBody,
  forceLink,
  forceCollide,
  forceCenter,
  forceRadial,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'

import type { BlockNode, RelationEdge } from './graph-model'

type Position = BlockNode['position']
type Dimensions = { width: number; height: number }
type Rectangle = Position & Dimensions
// Leave room for a short relation label between neighboring cards.
const NODE_GAP = 56

export interface LayoutContext {
  nodes: BlockNode[]
  edges: RelationEdge[]
  dimensions: ReadonlyMap<string, Dimensions>
  pinned: ReadonlyMap<string, Position>
}

export type LayoutAlgorithm = 'hierarchical' | 'radial' | 'force'

interface SimNode extends SimulationNodeDatum, Dimensions {
  id: string
  radius: number
  targetRadius?: number
}

type SimLink = SimulationLinkDatum<SimNode>

function dimensions(ctx: LayoutContext, id: string): Dimensions {
  return ctx.dimensions.get(id)!
}

function overlaps(a: Rectangle, b: Rectangle): boolean {
  return (
    a.x < b.x + b.width + NODE_GAP &&
    a.x > b.x - a.width - NODE_GAP &&
    a.y < b.y + b.height + NODE_GAP &&
    a.y > b.y - a.height - NODE_GAP
  )
}

function nearestFreePosition(rect: Rectangle, placed: Rectangle[]): Position {
  if (!placed.some((other) => overlaps(rect, other))) return rect

  let nearest = rect
  let distance = Infinity
  // Search along each axis so a late size change only moves nodes as far as necessary.
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height'
    for (const direction of [-1, 1]) {
      const candidate = { ...rect }
      let obstacle = placed.find((other) => overlaps(candidate, other))
      while (obstacle) {
        candidate[axis] =
          direction === 1
            ? obstacle[axis] + obstacle[size] + NODE_GAP
            : obstacle[axis] - rect[size] - NODE_GAP
        obstacle = placed.find((other) => overlaps(candidate, other))
      }
      const shift = Math.abs(candidate[axis] - rect[axis])
      if (shift < distance) {
        nearest = candidate
        distance = shift
      }
    }
  }
  return nearest
}

function placeNodes(
  ctx: LayoutContext,
  positions: ReadonlyMap<string, Position>,
  order: BlockNode[]
): BlockNode[] {
  const placed: Rectangle[] = []
  const result = new Map<string, Position>()
  for (const node of ctx.nodes) {
    const pinned = ctx.pinned.get(node.id)
    if (pinned) {
      result.set(node.id, pinned)
      placed.push({ ...pinned, ...dimensions(ctx, node.id) })
    }
  }
  for (const node of order) {
    if (result.has(node.id)) continue
    const rect = { ...(positions.get(node.id) ?? node.position), ...dimensions(ctx, node.id) }
    const { x, y } = nearestFreePosition(rect, placed)
    result.set(node.id, { x, y })
    placed.push({ ...rect, x, y })
  }
  return ctx.nodes.map((node) => {
    const position = result.get(node.id)!
    return position.x === node.position.x && position.y === node.position.y
      ? node
      : { ...node, position }
  })
}

function focalFirst(nodes: BlockNode[], focalId: string | null): BlockNode[] {
  const focal = nodes.find((node) => node.id === focalId)
  return focal ? [focal, ...nodes.filter((node) => node !== focal)] : nodes
}

export function resolveNodeOverlaps(ctx: LayoutContext, focalId: string | null): BlockNode[] {
  return placeNodes(ctx, new Map(), focalFirst(ctx.nodes, focalId))
}

function buildSimNodes(ctx: LayoutContext): SimNode[] {
  return ctx.nodes.map((node) => {
    const { width, height } = dimensions(ctx, node.id)
    const pinned = ctx.pinned.get(node.id)
    const position = pinned ?? node.position
    return {
      id: node.id,
      width,
      height,
      x: position.x + width / 2,
      y: position.y + height / 2,
      fx: pinned ? pinned.x + width / 2 : undefined,
      fy: pinned ? pinned.y + height / 2 : undefined,
      radius: Math.hypot(width, height) / 2,
    }
  })
}

function simulate(
  simNodes: SimNode[],
  forces: (sim: ReturnType<typeof forceSimulation<SimNode>>) => void
): Map<string, Position> {
  const simulation = forceSimulation(simNodes).stop()
  forces(simulation)
  for (let i = 0; i < 300; i++) {
    simulation.tick()
  }
  const positions = new Map<string, Position>()
  for (const simNode of simNodes) {
    positions.set(simNode.id, {
      x: (simNode.x ?? 0) - simNode.width / 2,
      y: (simNode.y ?? 0) - simNode.height / 2,
    })
  }
  return positions
}

function buildSimLinks(simNodes: SimNode[], edges: RelationEdge[]): SimLink[] {
  const ids = new Set(simNodes.map((node) => node.id))
  return edges
    .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    .map((edge) => ({ source: edge.source, target: edge.target }))
}

export function layoutHierarchical(ctx: LayoutContext): BlockNode[] {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: 'TB', nodesep: 80, ranksep: 120, marginx: 40, marginy: 40 })

  for (const node of ctx.nodes) {
    g.setNode(node.id, { ...dimensions(ctx, node.id) })
  }
  for (const edge of ctx.edges) {
    if (g.hasNode(edge.source) && g.hasNode(edge.target)) {
      g.setEdge(edge.source, edge.target)
    }
  }

  dagre.layout(g)

  const positions = new Map<string, Position>()
  for (const node of ctx.nodes) {
    const laidOut = g.node(node.id)
    if (laidOut) {
      positions.set(node.id, {
        x: laidOut.x - laidOut.width / 2,
        y: laidOut.y - laidOut.height / 2,
      })
    }
  }
  return placeNodes(ctx, positions, ctx.nodes)
}

export function layoutForce(ctx: LayoutContext): BlockNode[] {
  const simNodes = buildSimNodes(ctx)
  const simLinks = buildSimLinks(simNodes, ctx.edges)

  const positions = simulate(simNodes, (simulation) => {
    simulation
      .force('charge', forceManyBody().strength(-800))
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((node) => node.id)
          .distance(250)
          .strength(0.5)
      )
      .force(
        'collide',
        forceCollide<SimNode>()
          .radius((node) => node.radius + 40)
          .iterations(2)
      )
      .force('center', forceCenter(0, 0))
  })

  return placeNodes(ctx, positions, ctx.nodes)
}

export function layoutRadial(ctx: LayoutContext, focalId: string | null): BlockNode[] {
  const adjacency = new Map<string, string[]>()
  for (const edge of ctx.edges) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, [])
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, [])
    adjacency.get(edge.source)!.push(edge.target)
    adjacency.get(edge.target)!.push(edge.source)
  }

  const ringDepth = new Map<string, number>()
  if (focalId) {
    const visited = new Set<string>([focalId])
    const queue: Array<[string, number]> = [[focalId, 0]]
    ringDepth.set(focalId, 0)
    while (queue.length > 0) {
      const [current, depth] = queue.shift()!
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor)
          ringDepth.set(neighbor, depth + 1)
          queue.push([neighbor, depth + 1])
        }
      }
    }
    const maxDepth = Math.max(...ringDepth.values(), 0)
    for (const node of ctx.nodes) {
      if (!ringDepth.has(node.id)) ringDepth.set(node.id, maxDepth + 1)
    }
  } else {
    for (const node of ctx.nodes) ringDepth.set(node.id, 1)
  }

  const baseRadius = 300
  const radiusStep = 250
  const simNodes = buildSimNodes(ctx)
  const focal = simNodes.find((node) => node.id === focalId)
  const centerX = focal?.fx ?? 0
  const centerY = focal?.fy ?? 0
  if (focal) {
    focal.fx = centerX
    focal.fy = centerY
  }
  for (const node of simNodes) {
    const depth = ringDepth.get(node.id) ?? 1
    node.targetRadius = depth === 0 ? 0 : baseRadius + (depth - 1) * radiusStep
  }
  const simLinks = buildSimLinks(simNodes, ctx.edges)

  const positions = simulate(simNodes, (simulation) => {
    simulation
      .force('charge', forceManyBody().strength(-500))
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((node) => node.id)
          .distance(200)
          .strength(0.3)
      )
      .force(
        'collide',
        forceCollide<SimNode>()
          .radius((node) => node.radius + 30)
          .iterations(2)
      )
      .force(
        'radial',
        forceRadial<SimNode>((node) => node.targetRadius ?? 0, centerX, centerY).strength(0.8)
      )
  })

  return placeNodes(ctx, positions, focalFirst(ctx.nodes, focalId))
}

export function layoutNewNodes(
  ctx: LayoutContext,
  newNodeIds: ReadonlySet<string>
): BlockNode[] | null {
  const existingNodes = ctx.nodes.filter((node) => !newNodeIds.has(node.id))
  if (existingNodes.length === 0) return null

  const newNodes = ctx.nodes.filter((node) => newNodeIds.has(node.id))
  const anchors = new Map(existingNodes.map((node) => [node.id, node]))
  const fallback = {
    x:
      existingNodes.reduce(
        (sum, node) => sum + node.position.x + dimensions(ctx, node.id).width,
        0
      ) / existingNodes.length,
    y: existingNodes.reduce((sum, node) => sum + node.position.y, 0) / existingNodes.length,
  }
  const positions = new Map<string, Position>()
  const nextY = new Map<string | undefined, number>()

  for (const newNode of newNodes) {
    const connectedEdge = ctx.edges.find(
      (edge) =>
        (edge.source === newNode.id && anchors.has(edge.target)) ||
        (edge.target === newNode.id && anchors.has(edge.source))
    )
    const connectedId =
      connectedEdge && connectedEdge.source === newNode.id
        ? connectedEdge.target
        : connectedEdge?.source
    const anchor = connectedId ? anchors.get(connectedId) : undefined
    const x = anchor ? anchor.position.x + dimensions(ctx, anchor.id).width : fallback.x
    const y = nextY.get(connectedId) ?? anchor?.position.y ?? fallback.y
    positions.set(newNode.id, { x: x + 250, y })
    nextY.set(connectedId, y + dimensions(ctx, newNode.id).height + 50)
  }

  return placeNodes(ctx, positions, [...existingNodes, ...newNodes])
}
