import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Block,
  BlockForm,
  configStore,
  Cron,
  Job,
  JobManager,
  JobType,
  Log,
  Peer,
  Relation,
  RelationForm,
  SourceManager,
  SourceResolver,
  Storage,
  StorageType,
} from '../../packages/core/dist/index.js'

Object.assign(configStore.metaConfig, {
  INKCRE_PGREST_URL: 'https://database.example',
  INKCRE_JWT_SECRET: 'test-only-database-error-secret',
  INKCRE_PEER_ID: crypto.randomUUID(),
  telemetry_enabled: false,
})

const denied = () => Response.json({ message: 'permission denied' }, { status: 403 })
const blockFields = { resolver: 'core.source.v1', storage: null, content: '{}' }
const relationFields = { from_: 7, to_: 9, content: 'body' }
const block = Block.parse({ id: 7, ...blockFields })
const relation = Relation.parse({ id: 3, ...relationFields })

void test('directional relation queries never stand in for the complete graph', async (t) => {
  const resolver = new SourceResolver(block)
  const incoming = Relation.parse({ id: 4, from_: 2, to_: 7, content: 'reply' })
  const reads = []
  let allow = true
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.pathname !== '/relations') return Response.json([])
    const { from_, to_, or } = Object.fromEntries(url.searchParams)
    reads.push([from_, to_, or])
    if (!allow) return denied()
    return Response.json(from_ ? [relation] : to_ ? [incoming] : [relation, incoming])
  })
  assert.deepEqual(await resolver.getRelations({ includeIn: false, includeOut: false }), [])
  assert.deepEqual(await resolver.getRelations({ includeIn: false }), [relation])
  assert.deepEqual(await resolver.getRelations(), [relation, incoming])
  assert.deepEqual(await resolver.getRelations({ includeOut: false }), [incoming])
  allow = false
  const refreshIn = { includeOut: false, refresh: true }
  await assert.rejects(resolver.getRelations(refreshIn), /permission denied/)
  assert.deepEqual(await resolver.getRelations(), [relation, incoming])
  allow = true
  assert.deepEqual(await resolver.getRelations(refreshIn), [incoming])
  assert.deepEqual(await resolver.getRelations(), [relation, incoming])
  const both = [undefined, undefined, '(from_.in.(7),to_.in.(7))']
  assert.deepEqual(reads, [
    ['in.(7)', undefined, undefined],
    both,
    [undefined, 'in.(7)', undefined],
    [undefined, 'in.(7)', undefined],
    both,
  ])
})

void test('a failed relation lookup is not cached and a failed refresh preserves the last good result', async (t) => {
  const resolver = new SourceResolver(block)
  let allow = false
  t.mock.method(globalThis, 'fetch', async () => (allow ? Response.json([relation]) : denied()))
  await assert.rejects(resolver.getRelations(), /permission denied/)
  allow = true
  assert.deepEqual(await resolver.getRelations(), [relation])
  allow = false
  await assert.rejects(resolver.getRelations({ refresh: true }), /permission denied/)
  assert.deepEqual(await resolver.getRelations(), [relation])
})

void test('failed queries keep the database error instead of an empty list, schema error or 404', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => denied())
  await Promise.all(
    [
      Block.getAll(),
      Block.getRecent(),
      Relation.getAll(),
      Relation.getByPattern(7, 'body'),
      Cron.getAll(),
      Storage.getAll(),
      StorageType.getAll(),
      StorageType.get('http'),
      Log.get(1),
      JobType.get('example'),
      Peer.getSelf(),
      SourceManager.resolve(7),
      block.update(),
      relation.update(),
      BlockForm.parse(blockFields).create(),
      RelationForm.parse({ ...relationFields, id: undefined }).create(),
    ].map((request) => assert.rejects(request, /permission denied/))
  )
})

void test('an empty response still means no matching rows', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  assert.deepEqual(await Block.getRecent(), [])
  assert.deepEqual(await Relation.getByBlock(7), [])
  assert.equal(await SourceManager.resolve(7), null)
})

void test('a failed Peer refresh preserves the existing configuration', async (t) => {
  configStore.peerConfig.peer_http_timeout_ms = 1234
  t.mock.method(globalThis, 'fetch', async () => denied())
  await assert.rejects(configStore.loadPeerConfig(), /permission denied/)
  assert.equal(configStore.peerConfig.peer_http_timeout_ms, 1234)
})

for (const failure of ['claim', 'close']) {
  void test(`failed Job ${failure} is reported without retrying a write as a handler failure`, async (t) => {
    const job = {
      id: 1,
      type: 'test.failure',
      status: 'pending',
      parameters: {},
      abort_requested: false,
      timeout_seconds: 30,
      created_at: new Date(),
      started_at: null,
      closed_at: null,
    }
    const writes = []
    const handle = t.mock.fn(async () => {
      await assert.rejects(JobManager.checkAbortRequests(), /permission denied/)
    })
    t.mock.method(Job, 'get', async () => Job.parse(job))
    t.mock.method(globalThis, 'fetch', async (input, init) => {
      if (new URL(input).pathname !== '/jobs') return Response.json([])
      if (init.method === 'GET') return denied()
      const { status } = JSON.parse(init.body)
      writes.push(status)
      if (status === 'running' && failure !== 'claim') return Response.json([{ ...job, status }])
      return denied()
    })
    JobManager.registerHandler(job.type, {
      parameters: Job.shape.parameters,
      canHandle: () => true,
      handle,
    })
    t.after(() => JobManager.unregisterHandler(job.type))
    await assert.rejects(JobManager.run(job.id), /permission denied/)
    assert.deepEqual(writes, failure === 'claim' ? ['running'] : ['running', 'finished'])
    assert.equal(handle.mock.callCount(), failure === 'claim' ? 0 : 1)
  })
}

void test('a missing Peer cannot be reported as saved or recreated', async (t) => {
  const peer = Peer.parse({ name: 'test', created_at: new Date(), updated_at: new Date() })
  const writes = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    writes.push([init.method, JSON.parse(init.body)])
    return new URL(input).searchParams.has('select')
      ? Response.json([])
      : new Response(null, { status: 204 })
  })
  await assert.rejects(peer.save(), { status: 404 })
  await assert.rejects(peer.saveName(), { status: 404 })
  await assert.rejects(peer.saveConfig({ limit: 3 }), { status: 404 })
  assert.deepEqual(writes, [
    ['PATCH', { name: 'test', labels: [], config: {} }],
    ['PATCH', { name: 'test' }],
    ['PATCH', { config: { limit: 3 } }],
  ])
})
