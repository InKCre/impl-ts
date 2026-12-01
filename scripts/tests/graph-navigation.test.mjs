import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GraphNavigationRetrievalManager,
  configStore,
  MetaConfigSchema,
} from '../../packages/core/dist/index.js'

const findPath = (...args) => GraphNavigationRetrievalManager.findPath(...args)

function graphFixture(t, edges, { pageCap = 2 } = {}) {
  configStore.metaConfig = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: 'https://graph.example',
    INKCRE_JWT_SECRET: 'graph-fixture-secret',
  })
  const requests = []
  const blockIds = new Set(edges.flatMap(({ from_, to_ }) => [from_, to_]))
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    const query = url.searchParams
    const ids = (field) => query.get(field).slice(4, -1).split(',').map(Number)
    if (url.pathname === '/blocks') {
      return Response.json(
        ids('id')
          .filter((id) => blockIds.has(id))
          .map((id) => ({ id, storage: null, resolver: 'text', content: String(id) }))
      )
    }
    assert.equal(url.pathname, '/relations')
    assert.equal(query.get('order'), 'id.desc')
    const endpoint = query.has('from_') ? 'from_' : 'to_'
    const frontier = ids(endpoint)
    const filter = query.get('content')
    const cursor = query.get('id')
    assert.ok(!cursor || cursor.startsWith('lt.'))
    const before = cursor ? Number(cursor.slice(3)) : Infinity
    requests.push({ endpoint, frontier, before })
    const rows = edges
      .filter((edge) => frontier.includes(edge[endpoint]) && edge.id < before)
      .filter((edge) => !filter || filter === `in.(${edge.content})`)
      .sort((a, b) => b.id - a.id)
    return Response.json(rows.slice(0, Math.min(Number(query.get('limit')), pageCap)))
  })
  return requests
}

const edge = (id, from_, to_, content = 'connect') => ({ id, from_, to_, content })

void test('an older bridge survives short gateway pages and either traversal direction', async (t) => {
  const requests = graphFixture(t, [
    edge(1, 1, 2),
    edge(2, 2, 3),
    edge(3, 1, 4),
    edge(4, 1, 4),
    edge(5, 1, 4),
    edge(6, 1, 4),
    edge(7, 4, 3, 'excluded'),
  ])
  const options = { contents: ['connect'], maxHops: 2, maxExploredBlocks: 4 }
  const outbound = await findPath(1, 3, { ...options, direction: 'out' })
  assert.equal(outbound.status, 'found')
  assert.deepEqual(outbound.block_path, [1, 2, 3])
  assert.deepEqual(outbound.relation_path, [1, 2])
  assert.deepEqual(
    requests.filter(({ frontier }) => frontier[0] === 1).map(({ before }) => before),
    [Infinity, 5, 3, 1]
  )
  const inbound = await findPath(3, 1, { ...options, direction: 'in' })
  assert.equal(inbound.status, 'found')
  assert.deepEqual(inbound.block_path, [3, 2, 1])
  assert.deepEqual(inbound.relation_path, [2, 1])
  assert.deepEqual(await findPath(1, 3, { ...options, contents: ['excluded'] }), {
    status: 'not_found',
  })
})

void test('backward expansion follows incoming pages for outbound search', async (t) => {
  const requests = graphFixture(t, [
    edge(1, 2, 5),
    edge(2, 1, 2),
    edge(3, 1, 3),
    edge(4, 4, 5),
    edge(5, 4, 5),
    edge(6, 4, 5),
    edge(7, 4, 5),
  ])
  const result = await findPath(1, 5, { direction: 'out', maxHops: 2, maxExploredBlocks: 5 })
  assert.equal(result.status, 'found')
  assert.deepEqual(result.block_path, [1, 2, 5])
  assert.deepEqual(result.relation_path, [2, 1])
  assert.deepEqual(
    requests.filter(({ endpoint }) => endpoint === 'to_').map(({ before }) => before),
    [Infinity, 6, 4, 1]
  )
})

void test('Block and hop budgets stop traversal independently of the gateway page size', async (t) => {
  const requests = graphFixture(
    t,
    [edge(1, 1, 3), edge(2, 1, 2), edge(3, 1, 2), edge(4, 1, 2), edge(5, 1, 4)],
    { pageCap: 1 }
  )
  assert.deepEqual(await findPath(1, 3, { direction: 'out', maxExploredBlocks: 2 }), {
    status: 'limit_reached',
  })
  assert.equal(requests.length, 1)
  assert.deepEqual(await findPath(1, 3, { direction: 'out', maxHops: 0 }), {
    status: 'limit_reached',
  })
  assert.equal(requests.length, 1)
})
