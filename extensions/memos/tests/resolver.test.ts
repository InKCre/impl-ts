import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('Memos reads ordered attachment metadata and links without loading file bytes', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block, Relation } = await vite.ssrLoadModule(corePath)
  const { MemoResolver, MemoAttachmentResolver } = await vite.ssrLoadModule('/src/resolver.ts')

  const memo = Block.parse({
    id: 11,
    resolver: MemoResolver.type,
    storage: null,
    content: JSON.stringify({
      body: '# Field notes\n\n**Second paragraph.**',
      created_at: '2026-12-15T08:20:00.123456Z',
      updated_at: null,
      archived: true,
      visibility: 'protected',
    }),
  })
  const png = Block.parse({
    id: 12,
    resolver: MemoAttachmentResolver.type,
    storage: null,
    content: JSON.stringify({
      filename: '书架.png',
      media_type: 'image/png',
      size: 812,
      created_at: '2026-12-15T08:20:01Z',
    }),
  })
  const pdf = Block.parse({
    id: 13,
    resolver: MemoAttachmentResolver.type,
    storage: null,
    content: JSON.stringify({
      filename: '草图.pdf',
      media_type: 'application/pdf',
      size: 1974,
      created_at: '2026-12-15T08:20:02Z',
    }),
  })
  const pngContent = { id: 6, from_: 12, to_: 21, content: 'content' }
  const pdfContent = { id: 7, from_: 13, to_: 22, content: 'content' }
  const getMany = t.mock.method(Block, 'getMany', async () => [png, pdf])
  const getContentRelations = t.mock.method(Relation, 'getEndpointPage', async () => [
    pngContent,
    pdfContent,
  ])
  const find = t.mock.method(Block, 'find', () =>
    assert.fail('reading should not hydrate file blocks')
  )
  const reader = new MemoResolver(memo, [
    { from_: 11, to_: 12, content: 'attachment:1' },
    { from_: 11, to_: 13, content: 'attachment:0' },
    { from_: 26, to_: 11, content: 'parent' },
    { from_: 11, to_: 10, content: 'parent' },
    { from_: 11, to_: 27, content: 'reference' },
  ])

  assert.equal(
    await reader.getText({ context: 'lexical' }),
    '# Field notes\n\n**Second paragraph.**'
  )
  assert.equal(getMany.mock.callCount(), 0)
  const solved = await reader.getSolvedContent()
  assert.deepEqual(
    solved.attachments.map((item) => [item.root.filename, item.contentId]),
    [
      ['草图.pdf', 22],
      ['书架.png', 21],
    ]
  )
  assert.equal(solved.parentId, 10)
  assert.deepEqual(solved.referenceIds, [27])
  assert.equal(solved.root.visibility, 'protected')
  assert.deepEqual(getMany.mock.calls[0]?.arguments, [[13, 12]])
  assert.equal(getContentRelations.mock.callCount(), 1)
  assert.equal(find.mock.callCount(), 0)

  const graphPreview = new MemoResolver(memo, [{ from_: 11, to_: 12, content: 'attachment:1' }])
  assert.equal((await graphPreview.getSolvedContent()).attachments[0].root.filename, '书架.png')

  const attachment = new MemoAttachmentResolver(png, [pngContent])
  assert.equal((await attachment.getSolvedContent()).contentId, 21)
  assert.equal(await attachment.getText(), '书架.png')
})
