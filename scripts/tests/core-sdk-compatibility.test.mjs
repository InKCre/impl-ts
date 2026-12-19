import { resolveObjectURL } from 'node:buffer'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  authStore,
  Block,
  GraphNavigationRetrievalManager as graph,
  PdfResolver,
  Relation,
  BlockForm,
  configStore,
  databaseRuntimeContract,
  peerJwtContract,
  presentLexicalMatches,
  LexicalRetrievalManager,
  LexicalRetrievalDelegationError,
  Peer,
  PeerManager,
  PeerOutcomeUnknown,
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
    assert.deepEqual(
      await storage.getRawContent({ id: 1, storage: -4, content: pointer }),
      new Uint8Array([37, 80, 68, 70])
    )
    assert.equal(await storage.updateRawContent(pointer, new Uint8Array([1])), true)
    assert.equal(await storage.deleteRawContent(pointer), true)
    assert.equal(calls.length, 4)
    for (const call of calls) {
      assert.equal(call.url.startsWith(baseUrl + '/'), true)
      assert.equal(call.token, 'Bearer explicit-connection-test-token')
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

void test('Block reads and writes preserve file metadata and the storage pointer', async () => {
  const originalDbApi = Block.dbApi
  const writes = []
  let row = { id: 1, resolver: 'core.text.v1', storage: null, content: 'legacy inline text' }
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
    const legacy = await Block.get(1)
    assert.equal(legacy.file_metadata, undefined)
    assert.equal(await legacy.getHydratedContent(), 'legacy inline text')
    await legacy.update()
    assert.equal(Object.hasOwn(writes[0], 'file_metadata'), false)

    const content = '{"blob_id":"00000000-0000-4000-8000-000000000009"}'
    const fileMetadata = {
      filename: 'report.pdf',
      media_type: 'application/pdf',
      size: 0,
      created_at: '2026-12-19T12:00:00.123456+08:00',
      origin: 'memos',
    }
    const created = await BlockForm.parse({
      resolver: 'core.pdf.v1',
      storage: -4,
      content,
      file_metadata: fileMetadata,
    }).create()
    assert.deepEqual(created.file_metadata, fileMetadata)

    const found = await Block.get(created.id)
    const updated = await found.update()
    assert.deepEqual(updated.file_metadata, fileMetadata)
    assert.equal(writes.length, 3)
    for (const write of writes.slice(1)) {
      assert.deepEqual(write.file_metadata, fileMetadata)
      assert.equal(write.content, content)
      assert.equal(write.storage, -4)
    }
  } finally {
    Block.dbApi = originalDbApi
  }
})

void test('Block file metadata accepts absent values and rejects invalid facts', () => {
  const input = { resolver: 'core.file.v1', storage: null, content: '' }
  assert.equal(Block.parse({ ...input, id: 1, file_metadata: null }).file_metadata, null)
  assert.throws(() => BlockForm.parse({ ...input, id: 1 }))
  const fileMetadata = { filename: null, created_at: '2026-12-19T12:00:00' }
  assert.deepEqual(
    BlockForm.parse({ ...input, file_metadata: fileMetadata }).file_metadata,
    fileMetadata
  )
  for (const invalid of [[], { size: -1 }, { size: 1.5 }, { created_at: '2026-12-19' }]) {
    assert.throws(() => BlockForm.parse({ ...input, file_metadata: invalid }))
  }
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

void test('refresh replaces a PDF object URL and disposal releases the last one', async () => {
  const pdf = new PdfResolver({ getHydratedContent: async () => Uint8Array.of(37, 80, 68, 70) })
  const first = await pdf.getSolvedContent()
  assert.equal(resolveObjectURL(first.objectUrl).type, 'application/pdf')
  assert.equal(await pdf.getSolvedContent(), first)
  const next = await pdf.getSolvedContent({ refresh: true })
  assert.equal(resolveObjectURL(first.objectUrl), undefined)
  assert.equal(resolveObjectURL(next.objectUrl).size, 4)
  await pdf.dispose()
  assert.equal(resolveObjectURL(next.objectUrl), undefined)
})

void test('reverse traversal retains path order and counts both search frontiers', async (t) => {
  const edges = [
    [1, 2],
    [2, 3],
    [4, 3],
  ].map(([from_, to_], id) => Relation.parse({ id: id + 1, from_, to_, content: 'link' }))
  t.mock.method(Block, 'getMany', async (ids) =>
    ids.map((id) => Block.parse({ id, resolver: TextResolver.type, storage: null, content: '' }))
  )
  t.mock.method(Relation, 'getEndpointPage', async ({ endpoint, blockIds }) =>
    edges.filter((edge) => blockIds.has(edge[endpoint]))
  )
  const reverse = (options) => graph.findPath(3, 1, { direction: 'in', ...options })
  const result = await reverse({ maxExploredBlocks: 4 })
  assert.deepEqual(result.block_path, [3, 2, 1])
  assert.deepEqual(result.relation_path, [2, 1])
  assert.equal((await reverse({ maxExploredBlocks: 3 })).status, 'limit_reached')
  assert.equal((await reverse({ maxHops: 1 })).status, 'limit_reached')
  assert.equal((await graph.findPath(3, 1, { direction: 'out' })).status, 'not_found')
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
        },
      ],
    }
    const [modernPeer] = await presentRecallGroups(
      await LexicalRetrievalManager.retrieveCompactRecall(request, peer)
    )
    assert.equal(modernPeer.label, 'Full reading target')
    assert.equal(modernPeer.readable, true)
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
  const bytes = await catalog.getRawContent({ id: 1, storage: target.id, content: 'archived' })
  assert.equal(new TextDecoder().decode(bytes), 'archived')
})
