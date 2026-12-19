import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('lexical v1 displays stored parts of speech and only navigates documented relationships', async (t) => {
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
  const { loadLexicalRelations } = await vite.ssrLoadModule('/src/relations.ts')
  const type = 'extensions.learn_english.lexical.v1'
  const root = Block.parse({
    id: 1,
    storage: null,
    resolver: type,
    content: '{"text":"book","pos":["noun","verb"]}',
  })
  const synonym = Block.parse({
    id: 2,
    storage: null,
    resolver: type,
    content: '{"text":"volume"}',
  })
  const translation = Block.parse({
    id: 3,
    storage: null,
    resolver: 'core.text.v1',
    content: '书；预订',
  })
  const edges = [
    Relation.parse({ id: 1, from_: 2, to_: 1, content: 'synonyms' }),
    Relation.parse({ id: 2, from_: 1, to_: 2, content: 'synonyms' }),
    Relation.parse({ id: 3, from_: 1, to_: 3, content: 'in:zh' }),
    Relation.parse({ id: 4, from_: 3, to_: 1, content: 'in:en' }),
    Relation.parse({ id: 5, from_: 1, to_: 3, content: 'tag' }),
  ]
  const getMany = t.mock.method(Block, 'getMany', async () => [translation, synonym])

  await extension.initialize()
  t.after(() => extension.dispose())
  const Reader = Resolver.getClass(type)
  const reader = new Reader(root, edges)
  assert.deepEqual(await reader.getSolvedContent(), { text: 'book', pos: ['noun', 'verb'] })
  assert.equal(await reader.getText({ context: 'lexical' }), 'book')
  assert.deepEqual(await new Reader(synonym).getSolvedContent(), { text: 'volume', pos: [] })
  assert.equal(getMany.mock.callCount(), 0)
  assert.deepEqual(await loadLexicalRelations(reader), [
    { role: 'synonyms', language: undefined, targets: [{ id: 2, text: 'volume' }] },
    { role: 'translation', language: 'zh', targets: [{ id: 3, text: '书；预订' }] },
  ])
})
