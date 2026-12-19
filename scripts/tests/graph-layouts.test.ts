import assert from 'node:assert/strict'
import test from 'node:test'

import {
  layoutForce,
  layoutHierarchical,
  layoutNewNodes,
  layoutRadial,
  resolveNodeOverlaps,
  type LayoutContext,
} from '../../apps/web/src/views/info-base/graph/graph-layouts.ts'

function rssGraph(): LayoutContext {
  const ids = ['301', '302', '303', '304']
  return {
    nodes: ids.map((id) => ({
      id,
      type: 'block',
      position: { x: 0, y: 0 },
    })) as LayoutContext['nodes'],
    edges: ids
      .slice(1)
      .map((target) => ({ id: target, source: '301', target })) as LayoutContext['edges'],
    dimensions: new Map([
      ['301', { width: 320, height: 408 }],
      ['302', { width: 320, height: 247 }],
      ['303', { width: 238, height: 112 }],
      ['304', { width: 306, height: 272 }],
    ]),
    pinned: new Map(),
  }
}

function assertNoOverlap(nodes: LayoutContext['nodes'], dimensions: LayoutContext['dimensions']) {
  const boxes = nodes.map((node) => ({
    id: node.id,
    ...node.position,
    ...dimensions.get(node.id)!,
  }))
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      assert.ok(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
        `nodes ${a.id} and ${b.id} overlap`
      )
    }
  }
}

void test('all graph layouts separate measured cards and preserve a dragged position', () => {
  const graph = rssGraph()
  graph.pinned = new Map([['302', { x: 83.5, y: -16.75 }]])
  for (const nodes of [layoutRadial(graph, '301'), layoutForce(graph), layoutHierarchical(graph)]) {
    assert.deepEqual(nodes.find((node) => node.id === '302')?.position, graph.pinned.get('302'))
    assertNoOverlap(nodes, graph.dimensions)
  }
})

void test('a growing preview only displaces nearby unpinned cards', () => {
  const graph = rssGraph()
  const [root, dragged, neighbor, distant] = graph.nodes
  root!.position = { x: -160.5, y: -120.25 }
  dragged!.position = { x: -540, y: -50 }
  neighbor!.position = { x: 120, y: 100 }
  distant!.position = { x: 800, y: 800 }
  graph.pinned = new Map([[dragged!.id, dragged!.position]])

  const nodes = resolveNodeOverlaps(graph, '301')
  assert.equal(nodes[0], root)
  assert.equal(nodes[1], dragged)
  assert.notDeepEqual(nodes[2]?.position, neighbor!.position)
  assert.equal(nodes[3], distant)
  assertNoOverlap(nodes, graph.dimensions)
})

void test('incremental expansion keeps existing cards in place and stacks new cards using their measured heights', () => {
  const graph = rssGraph()
  const [root, existing] = graph.nodes
  root!.position = { x: -160, y: -120 }
  existing!.position = { x: 410, y: -120 }
  const nodes = layoutNewNodes(graph, new Set(['303', '304']))!
  assert.equal(nodes[0], root)
  assert.equal(nodes[1], existing)
  assertNoOverlap(nodes, graph.dimensions)
})
