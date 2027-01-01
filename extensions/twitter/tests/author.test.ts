import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('bookmark imports only link existing users, lexical reads never follow the link', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block, Relation, DBAPIClient } = await vite.ssrLoadModule(corePath)
  const { ArchivePostResolver, ArchiveUserResolver } = await vite.ssrLoadModule('/src/resolver.ts')
  const { importBookmarkBatch } = await vite.ssrLoadModule('/src/bookmark-import.ts')
  const user = { id: '17', name: 'Selected', handle: 'saved' }
  const author = Block.parse({
    id: 2,
    storage: null,
    resolver: ArchiveUserResolver.type,
    content: JSON.stringify(user),
  })
  const post = {
    id: '31',
    authorId: user.id,
    createdAt: '2026-01-01T00:00:00Z',
    text: { text: 'hello' },
  }
  const block = Block.parse({
    id: 1,
    storage: null,
    resolver: ArchivePostResolver.type,
    content: JSON.stringify(post),
  })
  for (const [model, table] of [
    [Block, 'blocks'],
    [Relation, 'relations'],
  ]) {
    model.dbApi = new DBAPIClient(
      table,
      model,
      'inkcre',
      'https://fixture.invalid',
      async () => 'test'
    )
  }
  let saved = false
  const writes: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (options?.method === 'GET') {
      const users = url.searchParams.get('resolver')?.includes(ArchiveUserResolver.type)
      return Response.json(saved && users ? [author] : [])
    }
    assert.equal(options?.method, 'POST')
    assert.ok(typeof options.body === 'string')
    writes.push(JSON.parse(options.body))
    return Response.json(url.pathname === '/blocks' ? [block] : [])
  })
  const batch = { posts: [post], media: [] }
  await importBookmarkBatch(batch)
  const postWrite = [
    { resolver: ArchivePostResolver.type, storage: null, content: JSON.stringify(post) },
  ]
  assert.deepEqual(writes, [postWrite])
  const uidOnly = new ArchivePostResolver(block, [])
  assert.deepEqual((await uidOnly.getSolvedContent()).author, { id: user.id })
  assert.equal(await uidOnly.getText(), 'author: 17\nhello')

  saved = true
  const edge = {
    from_: 1,
    to_: 2,
    content: JSON.stringify({ schema: 'extensions.twitter.reference.v1', type: 'author' }),
  }
  await importBookmarkBatch(batch)
  assert.deepEqual(writes, [postWrite, postWrite, [edge]])
  const reader = new ArchivePostResolver(block, [edge])
  const lookup = t.mock.method(Block, 'getMany', async () => [author])
  const expected = 'https://x.com/i/status/31\n31\nauthor: 17\nhello'
  assert.equal(await reader.getText({ context: 'lexical' }), expected)
  assert.equal(lookup.mock.callCount(), 0)
  assert.equal(await reader.getText(), 'Selected @saved\nhello')
  assert.equal(await reader.getText({ context: 'lexical' }), expected)
  assert.equal(lookup.mock.callCount(), 1)
})

void test('bookmark list keeps file order and retries after a lost response without duplicating history', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block, Relation, DBAPIClient } = await vite.ssrLoadModule(corePath)
  const { ArchivePostResolver, ArchiveUserResolver } = await vite.ssrLoadModule('/src/resolver.ts')
  const { saveBookmarkList } = await vite.ssrLoadModule('/src/bookmark-import.ts')
  for (const [model, table] of [
    [Block, 'blocks'],
    [Relation, 'relations'],
  ]) {
    model.dbApi = new DBAPIClient(
      table,
      model,
      'inkcre',
      'https://fixture.invalid',
      async () => 'test'
    )
  }
  const edges = [{ id: 1, from_: 7, to_: 11, content: 'bookmarks' }]
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname === '/blocks') {
      assert.equal(options?.method, 'GET')
      const users = url.searchParams.get('resolver')?.includes(ArchiveUserResolver.type)
      return Response.json(
        (users ? [7] : [11, 12]).map((id) => ({
          id,
          resolver: users ? ArchiveUserResolver.type : ArchivePostResolver.type,
          content: JSON.stringify({ id: String(id) }),
        }))
      )
    }
    assert.equal(url.pathname, '/relations')
    if (options?.method === 'GET') return Response.json(edges)
    assert.equal(options?.method, 'POST')
    assert.ok(typeof options.body === 'string')
    for (const edge of JSON.parse(options.body)) edges.push({ ...edge, id: edges.length + 1 })
    writes++
    return writes === 1
      ? Response.json({ message: 'lost response' }, { status: 400 })
      : Response.json([])
  })
  await assert.rejects(saveBookmarkList('7', ['12', '11']))
  await saveBookmarkList('7', ['12', '11'])
  assert.equal(writes, 1)
  assert.deepEqual(edges.slice(1), [
    { id: 2, from_: 7, to_: 12, content: 'bookmarks' },
    {
      id: 3,
      from_: 7,
      to_: 7,
      content: 'extensions.twitter.bookmarks.v1:{"kind":"history","postIds":["12","11"]}',
    },
  ])
  await assert.rejects(saveBookmarkList('7', ['13']))
  assert.equal(writes, 1)
  await saveBookmarkList('7', ['11'], '2026-01-01T00:00:00Z')
  assert.equal(
    edges[3]?.content,
    'extensions.twitter.bookmarks.v1:{"kind":"complete","postIds":["11"],"observedAt":"2026-01-01T00:00:00.000Z"}'
  )
})
