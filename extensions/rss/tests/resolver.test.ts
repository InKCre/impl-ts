import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('RSS readers consume stored RSS/Atom roots and follow persisted graph relationships', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block, Relation, Resolver } = await vite.ssrLoadModule(corePath)
  const { default: extension } = await vite.ssrLoadModule('/src/index.ts')
  const { rssTypes } = await vite.ssrLoadModule('/src/schema.ts')
  const { enclosureContent, loadFeedPage, loadItemLinks } =
    await vite.ssrLoadModule('/src/relations.ts')
  const { readingBody, safeHttpUrl } = await vite.ssrLoadModule('/src/presentation.ts')
  function block(id: number, resolver: string, content: object | string) {
    return Block.parse({
      id,
      resolver,
      storage: null,
      content: typeof content === 'string' ? content : JSON.stringify(content),
    })
  }
  const feed = block(10, rssTypes.feed, {
    source_instance_id: 2,
    family: 'atom',
    configured_url: 'https://example.test/releases.atom',
    title: 'Release notes',
    description: 'A synopsis',
  })
  const item = block(20, rssTypes.item, {
    source_native_id: 'urn:article:one',
    source_native_id_kind: 'atom_id',
    title: 'First article',
    summary: '<p>Summary &amp; notes</p>',
    authored_content: '<p>Original authored body</p>',
    authored_content_type: 'application/xhtml+xml',
  })
  const saved = block(21, 'core.text.v1', 'Saved article body')
  const second = block(22, rssTypes.item, { title: 'Second article' })
  const enclosure = block(23, rssTypes.enclosure, {
    family: 'rss',
    title: 'Audio recording',
    url: 'https://example.test/audio.mp3',
    declared_length: 0,
  })
  const edges = [
    Relation.parse({ id: 19, from_: item.id, to_: feed.id, content: 'feed' }),
    Relation.parse({ id: 12, from_: item.id, to_: enclosure.id, content: 'enclosure' }),
    Relation.parse({ id: 13, from_: item.id, to_: saved.id, content: 'full_text' }),
    Relation.parse({ id: 15, from_: enclosure.id, to_: 99, content: 'content' }),
    Relation.parse({ id: 20, from_: second.id, to_: feed.id, content: 'feed' }),
    Relation.parse({ id: 25, from_: saved.id, to_: item.id, content: 'full_text' }),
  ]
  const blocks = [feed, item, saved, second, enclosure]
  const find = t.mock.method(
    Block,
    'find',
    async (id: number) => blocks.find((block) => block.id === id) ?? null
  )
  t.mock.method(Block, 'getMany', async (ids: Iterable<number>) => {
    const allowed = new Set(ids)
    return blocks.filter((block) => allowed.has(block.id))
  })

  await extension.initialize()
  t.after(() => extension.dispose())
  const itemReader = new (Resolver.getClass(item.resolver))(item, edges)
  const relations = t.mock.method(itemReader, 'getRelations')
  assert.equal((await itemReader.getSolvedContent()).excerpt, 'Summary & notes')
  assert.equal(
    await itemReader.getText({ context: 'lexical' }),
    'First article\n\nSummary & notes\n\nOriginal authored body'
  )
  assert.equal(relations.mock.callCount(), 0)
  assert.equal(find.mock.callCount(), 0)

  assert.equal(await itemReader.getText(), 'First article\n\nSummary & notes\n\nSaved article body')
  assert.equal(find.mock.callCount(), 1)
  const outgoing = await itemReader.getRelations({ includeIn: false })
  assert.deepEqual(await loadItemLinks(outgoing), {
    feed: { id: feed.id, title: 'Release notes' },
    enclosures: [
      {
        id: enclosure.id,
        root: {
          family: 'rss',
          url: 'https://example.test/audio.mp3',
          declared_media_type: null,
          declared_length: 0,
          title: 'Audio recording',
        },
      },
    ],
  })

  const enclosureReader = new (Resolver.getClass(enclosure.resolver))(enclosure, edges)
  assert.equal((await enclosureReader.getSolvedContent()).root.title, 'Audio recording')
  assert.equal(await enclosureContent(enclosureReader), 99)
  assert.equal(find.mock.callCount(), 1)

  const feedReader = new (Resolver.getClass(feed.resolver))(feed, edges)
  assert.equal((await feedReader.getSolvedContent()).excerpt, 'A synopsis')
  t.mock.method(
    Relation,
    'getEndpointPage',
    async (options: { blockIds: number[]; endpoint: string; contents: string[] }) => {
      assert.deepEqual(options.blockIds, [feed.id])
      assert.equal(options.endpoint, 'to_')
      assert.deepEqual(options.contents, ['feed'])
      return [edges[4], edges[0]]
    }
  )
  assert.deepEqual(
    (await loadFeedPage(feed.id)).items.map((item: { id: number }) => item.id),
    [second.id, item.id]
  )

  assert.deepEqual(readingBody('<em>literal notation</em>', 'text/plain'), {
    content: '<em>literal notation</em>',
    format: 'text',
  })
  assert.deepEqual(readingBody('2 < 3'), { content: '2 < 3', format: 'text' })
  assert.equal(safeHttpUrl('javascript:alert(1)'), null)
  assert.equal(
    safeHttpUrl('https://example.test/releases.atom'),
    'https://example.test/releases.atom'
  )
})
