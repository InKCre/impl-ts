import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('bookmark imports reuse current posts, link only known authors and keep lexical reads local', async (t) => {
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
    id: '1987654321098765432',
    authorId: user.id,
    createdAt: '2026-01-01T00:00:00Z',
    text: { text: 'hello' },
  }
  const block = Block.parse({
    id: 3,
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
  const blocks: { id: number; resolver: string; content: string }[] = []
  const relations: unknown[] = []
  const writes: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (options?.method === 'GET') {
      if (url.pathname === '/relations') return Response.json(relations)
      const filter = url.searchParams.get('resolver')
      return Response.json(blocks.filter(({ resolver }) => filter?.includes(resolver)))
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

  // A retired numeric ID must not claim the new post or its author edge.
  blocks.push(
    { id: 1, resolver: 'extensions.twitter.tweet.v1', content: `{"id":${post.id}}` },
    author
  )
  const edge = {
    from_: block.id,
    to_: author.id,
    content: JSON.stringify({ schema: 'extensions.twitter.reference.v1', type: 'author' }),
  }
  await importBookmarkBatch(batch)
  assert.deepEqual(writes, [postWrite, postWrite, [edge]])
  blocks.push(block)
  relations.push(edge)
  await importBookmarkBatch(batch)
  assert.equal(writes.length, 3)
  const reader = new ArchivePostResolver(block, [
    edge,
    {
      from_: block.id,
      to_: 4,
      content: JSON.stringify({
        schema: 'extensions.twitter.reference.v1',
        type: 'media',
        position: 0,
      }),
    },
    {
      from_: block.id,
      to_: 5,
      content: JSON.stringify({ schema: 'extensions.twitter.reference.v1', type: 'quote' }),
    },
  ])
  const lookup = t.mock.method(Block, 'getMany', async () => [author])
  const expected = `https://x.com/i/status/${post.id}\n${post.id}\nauthor: 17\nhello`
  assert.equal(await reader.getText({ context: 'lexical' }), expected)
  assert.equal(lookup.mock.callCount(), 0)
  assert.equal(await reader.getText(), 'Selected @saved\nhello')
  assert.equal(await reader.getText({ context: 'lexical' }), expected)
  const preview = await reader.getPreviewContent()
  assert.deepEqual(preview.author, user)
  assert.equal(preview.references.filter(({ reference }) => reference.type === 'media').length, 1)
  assert.equal(reader.solvedContentState.value.status, 'idle')
  await reader.getSolvedContent()
  assert.deepEqual(
    lookup.mock.calls.map((call) => call.arguments[0]),
    [[2], [2], [2, 4, 5]]
  )
})
