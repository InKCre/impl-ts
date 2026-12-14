import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('Local Files indexes its own metadata even after reading the body', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block } = await vite.ssrLoadModule(corePath)
  const { LocalFileResolver, LocalFileV2Resolver } = await vite.ssrLoadModule('/src/resolver.ts')
  const metadata = {
    location: 'inkcre-peer-file://a143b185-f43d-47d1-8ef7-1d3857284b01/Notes/%E4%B8%AD%20A.txt',
    available: false,
    format: 'text',
    observed_at: '2026-10-23T06:00:00Z',
    issue: '文件损坏',
    revision: {
      sha256: 'a'.repeat(64),
      extractor: 'text',
      scope: 'text',
      extracted_at: '2026-10-22T06:00:00Z',
    },
  }
  const body = Block.parse({
    id: 20,
    storage: null,
    resolver: 'core.text.v1',
    content: '正文专有词',
  })
  const find = t.mock.method(Block, 'find', async () => body)
  for (const Reader of [LocalFileResolver, LocalFileV2Resolver]) {
    const root = Block.parse({
      id: 17,
      storage: null,
      resolver: Reader.type,
      content: JSON.stringify(metadata),
    })
    const reader = new Reader(root, [{ from_: root.id, to_: body.id, content: 'body' }])
    const relations = t.mock.method(reader, 'getRelations')
    const expected = '/Notes/中 A.txt\n原件已失效\n提取失败：文件损坏'
    const before = find.mock.callCount()
    assert.equal(await reader.getText({ context: 'lexical' }), expected)
    assert.equal(relations.mock.callCount(), 0)
    assert.equal(find.mock.callCount(), before)
    assert.match(await reader.getText(), /正文专有词/)
    assert.equal(await reader.getText({ context: 'lexical' }), expected)
    assert.equal(relations.mock.callCount(), 1)
    assert.equal(find.mock.callCount(), before + 1)
  }
})
