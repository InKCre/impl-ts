import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  authStore,
  Block,
  BlockForm,
  configStore,
  databaseRuntimeContract,
  decodeBlockFileContent,
  encodeBlockFileContent,
  getBlockStoragePointer,
  peerJwtContract,
  presentLexicalMatches,
  LexicalRetrievalManager,
  LexicalRetrievalDelegationError,
  Peer,
  PeerManager,
  PeerOutcomeUnknown,
  RetrievalProgramManager,
  RetrievalProgramError,
  presentRecallGroups,
  Resolver,
  TextResolver,
  DBAPIClient,
  PostgreSQLBinaryStorage,
  Storage,
  WritableStorage,
  rawPostgrestFetch,
} from '../../packages/core/dist/index.js'
import { DatabaseClient, WritableStorageCatalog } from '../../packages/core/dist/sdk/sdk.js'

const programFixtures = JSON.parse(
  await readFile(new URL('../../tests/fixtures/retrieval-program.json', import.meta.url), 'utf8')
)

void test('SDK submits script source and continues with a stable session ID on the requested Peer', async (t) => {
  const peer = '00000000-0000-4000-8000-000000000002'
  const { graphRecall, ranked, valueResult } = programFixtures
  const delegate = t.mock.method(PeerManager, 'delegateWithPeer', async () => ({
    peer,
    response: { status: 200, body: ranked },
  }))
  const request = { script: graphRecall.script }
  assert.deepEqual(await RetrievalProgramManager.run(request), ranked)

  delegate.mock.mockImplementation(async () => ({
    peer,
    response: { status: 200, body: valueResult },
  }))
  const continuation = { script: '[(h.entity, h.text()) for h in hits]', session: ranked.session }
  const continued = await RetrievalProgramManager.run(continuation, peer)
  assert.deepEqual(continued, valueResult)
  assert.equal(continued.session, continuation.session)
  assert.deepEqual(
    delegate.mock.calls.map(({ arguments: args }) => args),
    [
      ['core.retrieval_program.v2', { body: request }, null],
      ['core.retrieval_program.v2', { body: continuation }, peer],
    ]
  )
})

void test('SDK surfaces structured script errors independently of the HTTP status', async (t) => {
  const delegate = t.mock.method(PeerManager, 'delegateWithPeer')
  for (const [index, error] of programFixtures.errors.entries()) {
    delegate.mock.mockImplementation(async () => ({
      peer: crypto.randomUUID(),
      response: { status: [422, 422, 429, 410, 409][index], body: error },
    }))
    await assert.rejects(RetrievalProgramManager.run({ script: 'retrieve()' }), (cause) => {
      assert.ok(cause instanceof RetrievalProgramError)
      assert.equal(cause.message, error.message)
      assert.deepEqual(cause.details, error)
      return true
    })
  }
})

void test('SDK 0.4 preserves the legacy JWT default without changing database admission truth', async () => {
  const generated = JSON.parse(
    await readFile(
      new URL('../../packages/core/src/database/runtime-contract.generated.json', import.meta.url),
      'utf8'
    )
  )
  assert.equal(Object.hasOwn(generated.jwt, 'maximum_lifetime_seconds'), false)
  assert.equal(peerJwtContract.maximum_lifetime_seconds, 86_400)
  assert.equal(databaseRuntimeContract.jwt, peerJwtContract)
  configStore.metaConfig.INKCRE_JWT_SECRET = 'sdk-compatibility-test-only'
  try {
    const token = await authStore.newToken()
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    assert.equal(claims.exp - claims.iat, peerJwtContract.maximum_lifetime_seconds)
  } finally {
    configStore.metaConfig.INKCRE_JWT_SECRET = ''
  }
})

void test('binary storage keeps its explicit connection for create, read, update and delete', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  const id = '00000000-0000-4000-8000-000000000009'
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, token: new Headers(init.headers).get('Authorization') })
    if (url.includes('create_storage_blob')) return Response.json(id)
    if (url.includes('read_storage_blob')) return new Response(new Uint8Array([37, 80, 68, 70]))
    return Response.json([{ id }])
  }
  try {
    const token = async () => 'explicit-connection-test-token'
    const baseUrl = 'https://connection.test/database'
    const storage = new PostgreSQLBinaryStorage(
      { id: -4, type: 'postgresql_binary' },
      (path, options) => rawPostgrestFetch(path, { ...options, baseUrl, tokenProvider: token }),
      new DBAPIClient('storage_blobs', undefined, 'inkcre', baseUrl, token)
    )
    const pointer = await storage.createRawContent(new Uint8Array([37, 80, 68, 70]))
    assert.deepEqual(JSON.parse(pointer), { blob_id: id })
    const block = { id: 1, storage: -4, content: encodeBlockFileContent(pointer, { size: 4 }) }
    assert.deepEqual(await storage.getRawContent(block), new Uint8Array([37, 80, 68, 70]))
    assert.equal(
      await storage.updateRawContent(getBlockStoragePointer(block), new Uint8Array([1])),
      true
    )
    assert.equal(await storage.deleteRawContent(getBlockStoragePointer(block)), true)
    assert.equal(calls.length, 4)
    for (const call of calls) {
      assert.equal(call.url.startsWith(baseUrl + '/'), true)
      assert.equal(call.token, 'Bearer explicit-connection-test-token')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

void test('Block reads and writes file metadata inside content', async () => {
  const originalDbApi = Block.dbApi
  const writes = []
  const fileMetadata = {
    filename: 'report.pdf',
    media_type: 'application/pdf',
    size: 0,
    created_at: '2026-12-19T12:00:00.123456+08:00',
    origin: 'memos',
  }
  const pointer = ' { "blob_id" : "00000000-0000-4000-8000-000000000009" } '
  const content = encodeBlockFileContent(pointer, fileMetadata)
  let row = { id: 1, resolver: 'core.text.v1', storage: null, content }
  Block.dbApi = new DatabaseClient('blocks', Block, {
    baseUrl: 'https://connection.test/database',
    tokenProvider: async () => 'block-file-metadata-test-token',
    fetch: async (_input, init) => {
      if (init.method === 'POST') {
        const payload = JSON.parse(init.body)
        writes.push(payload)
        row = { ...payload, id: row.id }
      }
      return Response.json([row])
    },
  })
  try {
    const inline = await Block.get(1)
    assert.equal(inline.fileMetadata, undefined)
    assert.equal(await inline.getHydratedContent(), content)
    await inline.update()

    const created = await BlockForm.parse({
      resolver: 'core.pdf.v1',
      storage: -4,
      content,
    }).create()
    assert.deepEqual(created.fileMetadata, fileMetadata)

    const found = await Block.get(created.id)
    assert.equal(getBlockStoragePointer(found), pointer)
    found.content = encodeBlockFileContent(getBlockStoragePointer(found), {
      ...found.fileMetadata,
      filename: 'updated.pdf',
    })
    const updated = await found.update()
    assert.deepEqual(updated.fileMetadata, { ...fileMetadata, filename: 'updated.pdf' })
    assert.equal(writes.length, 3)
    for (const write of writes) assert.equal(Object.hasOwn(write, 'file_metadata'), false)
    assert.equal(writes[0].content, content)
    assert.deepEqual(JSON.parse(writes[1].content), { pointer, file_metadata: fileMetadata })
    assert.deepEqual(JSON.parse(writes[2].content), {
      pointer,
      file_metadata: { ...fileMetadata, filename: 'updated.pdf' },
    })
  } finally {
    Block.dbApi = originalDbApi
  }
})

void test('stored file wrappers preserve legacy and malformed content at the storage boundary', () => {
  const pointer = ' https://test.example/%2F '
  for (const content of [
    pointer,
    '{"blob_id":"00000000-0000-4000-8000-000000000009"}',
    '{"pointer":"driver-specific"}',
    '{"pointer":"a","file_metadata":[]}',
    '{"pointer":"a","file_metadata":null}',
    '{"pointer":"a","file_metadata":{},"extra":1}',
  ]) {
    const block = { storage: -4, content }
    assert.equal(decodeBlockFileContent(block), undefined)
    assert.equal(getBlockStoragePointer(block), content)
  }
  for (const invalid of [
    [],
    { size: -1 },
    { size: 1.5 },
    { created_at: '2026-12-19' },
    { typo: 1 },
  ]) {
    assert.throws(() => encodeBlockFileContent(pointer, invalid))
  }
  assert.equal(encodeBlockFileContent(pointer, { filename: null }), pointer)
  assert.deepEqual(
    decodeBlockFileContent({ storage: -4, content: '{"pointer":"","file_metadata":{}}' }),
    { pointer: '', fileMetadata: {} }
  )
  const invalidMetadata = { storage: -4, content: '{"pointer":"a","file_metadata":{"size":-1}}' }
  assert.deepEqual(decodeBlockFileContent(invalidMetadata), {
    pointer: 'a',
    fileMetadata: undefined,
  })
  assert.throws(() =>
    BlockForm.parse({ id: 1, resolver: 'core.file.v1', storage: -4, content: pointer })
  )
})

void test('optional recall APIs preserve an ordinary resolver and its original match', async () => {
  TextResolver.previewRenderer = { render: () => null }
  TextResolver.solvedContentRenderer = { render: () => null }
  Resolver.register(TextResolver.type, TextResolver)
  const block = Block.parse({
    id: 1,
    resolver: TextResolver.type,
    content: 'article',
    storage: null,
    updated_at: '2026-10-21T00:00:00Z',
  })
  const match = { block, label: 'Article', excerpt: 'article', evidence: 'text_substring', rank: 1 }
  const resolver = new TextResolver(block)
  assert.equal(await resolver.getRecallTarget(match), null)
  const [group] = await presentLexicalMatches([match])
  assert.equal(group.block, block)
  assert.equal(group.readable, false)
  assert.equal(group.matches[0], match)
})

void test('a recording can own both transcripts without absorbing notes or disputed parts', async () => {
  const block = (id, resolver) => Block.parse({ id, resolver, content: 'caption', storage: null })
  const recording = block(70, 'example.recording')
  const matches = [71, 72, 73].map((id) => ({
    block: block(id, 'example.transcript'),
    label: 'Transcript',
    excerpt: String(id),
    evidence: 'text_substring',
    rank: 1,
  }))
  let reads = 0
  class Recording extends Resolver {
    static type = 'example.recording'
    static previewRenderer = { render: () => null }
    static solvedContentRenderer = this.previewRenderer
    static async findRecallOwners() {
      return new Map([
        [71, recording],
        [72, recording],
      ])
    }
    async getRecallTarget(match) {
      reads++
      return { block: this.block, label: 'Recording', description: '', excerpt: match.excerpt }
    }
  }
  class Other extends Recording {
    static type = 'example.other'
    static async findRecallOwners() {
      return new Map([[72, block(74, this.type)]])
    }
  }
  Resolver.register(Recording.type, Recording)
  try {
    const groups = await presentLexicalMatches(matches)
    assert.deepEqual(
      groups.map((group) => group.block.id),
      [70, 73]
    )
    assert.deepEqual(groups[0].matches, matches.slice(0, 2))
    assert.equal(reads, 1)
    Resolver.register(Other.type, Other)
    const disputed = await presentLexicalMatches(matches)
    assert.deepEqual(
      disputed.map((group) => group.block.id),
      [70, 72, 73]
    )
  } finally {
    Resolver.unregister(Other.type, Other)
    Resolver.unregister(Recording.type, Recording)
  }
})

void test('target discovery performs one search, preserves ordered evidence and falls back only before execution', async (t) => {
  const block = (id) => ({ id, resolver: 'uninstalled.reader', content: 'raw', storage: null })
  const matches = [8, 2].map((id) => ({
    block: block(id),
    label: 'Raw',
    excerpt: 'Hit ' + id,
    evidence: 'text_substring',
    rank: 10 - id,
  }))
  const group = { block: block(5), label: 'Reading target', matches }
  const peer = crypto.randomUUID()
  const capabilities = ['lexical.v1', 'lexical.targets.v1'].map((name) => ({
    id: 'core.feature_retrieval.' + name,
    inbound: {
      protocol: 'core.peer.protocol.http.v1',
      parameters: { method: 'POST', url: 'https://peer.test/' + name },
    },
  }))
  PeerManager.setupBuiltinOutbounds()
  t.mock.method(PeerManager, 'getCurrentPeerRef', () => crypto.randomUUID())
  t.mock.method(Peer.dbApi, 'from', () => ({
    select() {
      return this
    },
    gt() {
      return this
    },
    neq() {
      return this
    },
    eq(_key, id) {
      assert.equal(id, peer)
      return {
        data: [
          { id: peer, name: 'test', created_at: new Date(), updated_at: new Date(), capabilities },
        ],
      }
    },
  }))
  t.mock.method(authStore, 'getToken', async () => 'test')
  const calls = []
  let response = { groups: [group] }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url.pathname + url.search, JSON.parse(init.body)])
    if (!response) throw new Error('unknown outcome')
    return Response.json(response)
  })
  const request = { query: '  Hit  ', limit: 2 }
  const responseData = await LexicalRetrievalManager.retrieveRecall(request, peer)
  const [result] = await presentRecallGroups(responseData)
  await presentRecallGroups(responseData)
  assert.equal(result.block.id, 5)
  assert.equal(result.label, group.label)
  assert.equal(result.readable, false)
  assert.equal(result.excerpt, 'Hit 8')
  assert.equal(result.matches[0].block instanceof Block, true)
  assert.equal(result.matches[0].block.content, 'raw')
  assert.deepEqual(
    result.matches.map(({ block }) => block.id),
    [8, 2]
  )

  const compactMatches = matches.map(({ block: { id, resolver }, ...evidence }) => ({
    ...evidence,
    block: { id, resolver },
  }))
  // A Peer that ignores compact still has the same search and reading targets.
  const [oldPeer] = await presentRecallGroups(
    await LexicalRetrievalManager.retrieveCompactRecall(request, peer)
  )
  assert.equal(oldPeer.block.id, group.block.id)
  assert.equal(oldPeer.readable, false)
  assert.equal(oldPeer.matchesTotal, undefined)
  assert.deepEqual(oldPeer.matches, compactMatches)

  class Reader extends Resolver {
    static type = 'example.reader'
    static previewRenderer = { render: () => null }
    static solvedContentRenderer = this.previewRenderer
    async getRecallTarget(match) {
      assert.equal(this.block instanceof Block, true)
      assert.deepEqual(match, compactMatches[0])
      return {
        block: this.block,
        label: this.block.content,
        description: '',
        excerpt: match.excerpt,
      }
    }
  }
  Resolver.register(Reader.type, Reader)
  try {
    response = {
      groups: [
        {
          ...group,
          block: { ...group.block, resolver: Reader.type, content: 'Full reading target' },
          matches: compactMatches,
          matches_total: 14,
        },
      ],
    }
    const [modernPeer] = await presentRecallGroups(
      await LexicalRetrievalManager.retrieveCompactRecall(request, peer)
    )
    assert.equal(modernPeer.label, 'Full reading target')
    assert.equal(modernPeer.readable, true)
    assert.equal(modernPeer.matchesTotal, 14)
    assert.deepEqual(modernPeer.matches, compactMatches)
  } finally {
    Resolver.unregister(Reader.type, Reader)
  }
  assert.deepEqual(calls, [
    ['/lexical.targets.v1', { query: 'Hit', limit: 2 }],
    ['/lexical.targets.v1?compact=true', { query: 'Hit', limit: 2 }],
    ['/lexical.targets.v1?compact=true', { query: 'Hit', limit: 2 }],
  ])

  response = { groups: [{ ...group, matches: [] }] }
  await assert.rejects(
    LexicalRetrievalManager.retrieveCompactRecall(request, peer),
    LexicalRetrievalDelegationError
  )
  response = null
  await assert.rejects(
    LexicalRetrievalManager.retrieveCompactRecall(request, peer),
    PeerOutcomeUnknown
  )
  assert.equal(calls.length, 5)
  response = { matches }
  // Path selection always addresses the raw Block interface, even on a modern Peer.
  const path = await LexicalRetrievalManager.retrieve(request, peer)
  assert.equal(path.matches[0].block instanceof Block, true)
  capabilities.pop()
  const legacy = await presentRecallGroups(
    await LexicalRetrievalManager.retrieveCompactRecall(request, peer)
  )
  assert.deepEqual(
    legacy.map(({ block }) => block.id),
    [8, 2]
  )
  assert.equal(legacy[0].matches[0].block instanceof Block, true)
  assert.deepEqual(
    calls.slice(5).map(([path]) => path),
    ['/lexical.v1', '/lexical.v1']
  )
})

void test('a pool follows the host registry and archived blocks keep their physical target', async () => {
  const type = 'fixture.custom-archive'
  const rows = [
    { id: 3, type, config: {} },
    { id: 4, type: 'writable_pool', config: { storage_ids: [3] } },
  ]
  const catalog = new WritableStorageCatalog(
    {
      baseUrl: 'https://archive.example',
      tokenProvider: async () => 'fixture',
      fetch: async (input) => {
        const url = new URL(input)
        if (url.pathname === '/storage_types')
          return Response.json(rows.map((row) => ({ id: row.type })))
        const id = url.searchParams.get('id')
        return Response.json(id ? rows.find((row) => id === 'eq.' + row.id) : rows)
      },
    },
    WritableStorage
  )
  assert.deepEqual(await catalog.listTargets(), [])
  class Archive extends WritableStorage {
    async _getRawContent(block) {
      return new TextEncoder().encode(block.content)
    }
  }
  Storage.register(type, Archive)
  assert.deepEqual(
    (await catalog.listTargets()).map((row) => row.id),
    [3, 4]
  )
  const target = await catalog.openWriteTarget(4)
  assert.equal(target.id, 3)
  assert.ok(target.storage instanceof Archive)
  rows.pop()
  const pointer = '{"pointer":"archived","file_metadata":{}}'
  const content = encodeBlockFileContent(pointer, { filename: 'archive' })
  const bytes = await catalog.getRawContent({ id: 1, storage: target.id, content })
  assert.equal(new TextDecoder().decode(bytes), pointer)
})

void test('retrieval keeps continuations and never reroutes a target cursor or evidence request to raw search', async (t) => {
  const { SemanticRetrievalManager, CapabilityDelegationUnavailable } =
    await import('../../packages/core/dist/index.js')
  const calls = []
  let unavailable = false
  const peer = crypto.randomUUID()
  t.mock.method(PeerManager, 'delegateWithPeer', async (capability, request) => {
    calls.push([capability, request])
    if (unavailable) throw new CapabilityDelegationUnavailable('unsupported')
    if (capability.includes('semantic'))
      return {
        peer,
        response: {
          status: 200,
          body: { profile: 4, metric: 'cosine', matches: [], next_cursor: 'vectors' },
        },
      }
    if (capability.endsWith('targets.v1'))
      return { peer, response: { status: 200, body: { groups: [], next_cursor: 'targets' } } }
    return { peer, response: { status: 200, body: { matches: [], next_cursor: 'raw' } } }
  })
  assert.equal(
    (await LexicalRetrievalManager.retrieve({ query: 't', limit: 100, cursor: 'x' })).next_cursor,
    'raw'
  )
  assert.equal(
    (
      await LexicalRetrievalManager.retrieveCompactRecall({
        query: ' t ',
        limit: 27,
        cursor: 'y',
        evidence_for: 8,
        matches_limit: 21,
      })
    ).next_cursor,
    'targets'
  )
  assert.equal(
    (await SemanticRetrievalManager.retrieve({ query: 't', cursor: 'z', options: { limit: 100 } }))
      .next_cursor,
    'vectors'
  )
  assert.deepEqual(calls[0][1].body, { query: 't', limit: 100, cursor: 'x' })
  assert.deepEqual(calls[1][1], {
    body: { query: 't', limit: 27, cursor: 'y', evidence_for: 8 },
    query: { compact: ['true'], matches_limit: ['21'] },
  })
  assert.equal(calls[2][1].body.cursor, 'z')
  unavailable = true
  for (const request of [{ cursor: 'y' }, { evidence_for: 8 }]) {
    await assert.rejects(
      LexicalRetrievalManager.retrieveCompactRecall({ query: 't', ...request }),
      CapabilityDelegationUnavailable
    )
  }
  assert.equal(calls.length, 5)
  await assert.rejects(LexicalRetrievalManager.retrieve({ query: 't', limit: 101 }))
  await assert.rejects(
    LexicalRetrievalManager.retrieveRecall({
      query: 't',
      evidence_for: 8,
      filters: { storage: { eq: 1 } },
    })
  )
  assert.equal(calls.length, 5)
})

void test('continuations stay with the actual executing Peer after initial failover', async (t) => {
  const { CapabilityDelegationUnavailable } = await import('../../packages/core/dist/index.js')
  let live = [crypto.randomUUID(), crypto.randomUUID()].map((id) => ({
    id,
    name: 'search',
    created_at: new Date(),
    updated_at: new Date(),
    capabilities: [
      {
        id: 'core.feature_retrieval.lexical.v1',
        inbound: {
          protocol: 'core.peer.protocol.http.v1',
          parameters: { method: 'POST', url: 'https://peer.test/' + id },
        },
      },
    ],
  }))
  PeerManager.setupBuiltinOutbounds()
  t.mock.method(PeerManager, 'getCurrentPeerRef', () => crypto.randomUUID())
  t.mock.method(Peer.dbApi, 'from', () => ({
    data: live,
    select() {
      return this
    },
    gt() {
      return this
    },
    neq() {
      return this
    },
    eq(_key, id) {
      return { data: live.filter((peer) => peer.id === id) }
    },
  }))
  t.mock.method(authStore, 'getToken', async () => 'test')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { cursor } = JSON.parse(init.body)
    calls.push({ peer: url.pathname.slice(1), cursor })
    if (calls.length === 1)
      return new Response(null, {
        status: 503,
        headers: { 'InkCre-Peer-Execution': 'not-executed' },
      })
    // A response body cannot select its own route.
    return Response.json({ peer: calls[0].peer, matches: [], next_cursor: 'remote-only' })
  })
  const first = await LexicalRetrievalManager.retrieve({ query: 't' })
  assert.notEqual(calls[0].peer, calls[1].peer)
  assert.equal(first.peer, calls[1].peer)
  const next = () =>
    LexicalRetrievalManager.retrieve({ query: 't', cursor: first.next_cursor }, first.peer)
  await next()
  assert.deepEqual(calls[2], { peer: first.peer, cursor: 'remote-only' })
  live = live.filter((peer) => peer.id !== first.peer)
  await assert.rejects(next(), CapabilityDelegationUnavailable)
  assert.equal(calls.length, 3)
})

void test('ranked capabilities share envelope validation and keep domain errors', async (t) => {
  const {
    SemanticRetrievalDelegationError,
    SemanticRetrievalManager,
    SemanticRetrievalRequestSchema,
  } = await import('../../packages/core/dist/index.js')
  const peer = crypto.randomUUID()
  const delegate = t.mock.method(PeerManager, 'delegateWithPeer')
  for (const response of [
    {},
    { status: 200 },
    { status: 200, body: {} },
    { status: 422, body: { private: 'not public' } },
  ]) {
    delegate.mock.mockImplementation(async () => ({ peer, response }))
    for (const [manager, Failure] of [
      [LexicalRetrievalManager, LexicalRetrievalDelegationError],
      [SemanticRetrievalManager, SemanticRetrievalDelegationError],
    ]) {
      await assert.rejects(manager.retrieve({ query: 't' }), (error) => {
        assert.ok(error instanceof Failure)
        assert.doesNotMatch(error.message, /not public/)
        return true
      })
    }
  }
  const defaults = SemanticRetrievalRequestSchema.parse({ query: 't' })
  const explicit = SemanticRetrievalRequestSchema.parse({ query: 't', options: {} })
  assert.deepEqual(defaults, explicit)
  assert.notEqual(defaults.options, explicit.options)
})

void test('path exploration pages parallel relations without spending the distinct Block budget', async (t) => {
  const { GraphNavigationRetrievalManager: graph, Relation } =
    await import('../../packages/core/dist/index.js')
  const block = (id) => Block.parse({ id, resolver: 'test.reader', storage: null, content: 'test' })
  t.mock.method(Block, 'getMany', async (ids) => [...new Set(ids)].map(block))
  // Many parallel edges, then the single edge which reaches the requested third Block.
  const requests = []
  t.mock.method(Relation, 'getEndpointPage', async ({ blockIds, endpoint, cursor, limit }) => {
    requests.push([endpoint, cursor, limit])
    if (![...blockIds].includes(1) || endpoint !== 'from_') return []
    const top = (cursor ?? 10002) - 1
    return Array.from({ length: Math.min(limit, top) }, (_, i) => {
      const id = top - i
      return { id, from_: 1, to_: id === 1 ? 3 : 2, content: 'edge' }
    })
  })
  const path = await graph.findPath(1, 3, { direction: 'out', maxExploredBlocks: 3 })
  assert.equal(path.status, 'found')
  assert.deepEqual(path.block_path, [1, 3])
  assert.deepEqual(path.relation_path, [1])
  assert.ok(requests.length > 1)
  assert.equal(
    (await graph.findPath(1, 3, { direction: 'out', maxExploredBlocks: 2 })).status,
    'limit_reached'
  )
})

void test('a one-shot neighborhood filter is applied to both directions before paging', async (t) => {
  const { GraphNavigationRetrievalManager: graph, Relation } =
    await import('../../packages/core/dist/index.js')
  const block = (id) => Block.parse({ id, resolver: 'test.reader', storage: null, content: 'test' })
  t.mock.method(Block, 'getMany', async (ids) => [...new Set(ids)].map(block))
  t.mock.method(Block, 'find', async (id) => block(id))
  const seen = []
  const edge = (id, from_, to_) => Relation.parse({ id, from_, to_, content: 'edge' })
  t.mock.method(Relation, 'getEndpointPage', async ({ endpoint, contents }) => {
    seen.push([...contents])
    return endpoint === 'to_' ? [edge(4, 1, 1), edge(3, 2, 1)] : [edge(4, 1, 1), edge(2, 1, 3)]
  })
  const result = await graph.getBlockNeighborhood(1, {
    contents: new Set(['edge']).values(),
    limit: 2,
  })
  assert.deepEqual(seen, [['edge'], ['edge']])
  assert.deepEqual(
    result.graph.relations.map(({ id }) => id),
    [4, 3]
  )
  assert.equal(result.next_cursor, 3)
})

void test('the smaller path frontier can expand in reverse without reversing the returned path', async (t) => {
  const { GraphNavigationRetrievalManager: graph, Relation } =
    await import('../../packages/core/dist/index.js')
  const block = (id) => Block.parse({ id, resolver: 'test.reader', storage: null, content: 'test' })
  const edges = [
    [1, 2],
    [1, 3],
    [3, 4],
    [4, 5],
  ]
    .map(([from_, to_], index) => Relation.parse({ id: index + 1, from_, to_, content: 'step' }))
    .reverse()
  t.mock.method(Block, 'getMany', async (ids) => [...new Set(ids)].map(block))
  t.mock.method(Relation, 'getEndpointPage', async ({ blockIds, endpoint, contents }) => {
    assert.deepEqual(contents, ['step'])
    return edges.filter((row) => [...blockIds].includes(row[endpoint]))
  })
  const find = (from, to, direction, maxHops = 3) =>
    graph.findPath(from, to, { direction, maxHops, contents: ['step'] })
  const forward = await find(1, 5, 'out')
  assert.deepEqual(forward.block_path, [1, 3, 4, 5])
  assert.deepEqual(forward.relation_path, [2, 3, 4])
  assert.deepEqual((await find(5, 1, 'in')).block_path, [5, 4, 3, 1])
  assert.deepEqual((await find(5, 1, 'both')).relation_path, [4, 3, 2])
  assert.equal((await find(1, 5, 'out', 2)).status, 'limit_reached')
  assert.equal((await find(5, 1, 'out')).status, 'not_found')
})
