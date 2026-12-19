import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

void test('Telegram reads archived and pending attachments, with materialization only on request', async (t) => {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())
  const { Block, PeerManager, Resolver } = await vite.ssrLoadModule(corePath)
  const { TelegramAttachmentResolver, LegacyTelegramMessageResolver } =
    await vite.ssrLoadModule('/src/resolver.ts')
  const { default: extension } = await vite.ssrLoadModule('/src/index.ts')
  const root = Block.parse({
    id: 11,
    resolver: TelegramAttachmentResolver.type,
    storage: null,
    content: JSON.stringify({
      kind: 'document',
      file_id: 'opaque',
      file_unique_id: 'stable',
      filename: '记录.pdf',
      mime_type: 'application/pdf',
      file_size: 314,
    }),
  })
  const caption = Block.parse({
    id: 12,
    resolver: 'core.html.v1',
    storage: null,
    content: '<strong>书架</strong> &amp; 图纸',
  })
  const find = t.mock.method(Block, 'find', async (id: number) => {
    assert.equal(id, caption.id, 'stored file content should only be opened on click')
    return caption
  })
  const delegate = t.mock.method(PeerManager, 'delegate', async () => ({
    status: 200,
    body: {
      id: 13,
      storage: -4,
      resolver: 'core.pdf.v1',
      content: 'opaque storage pointer',
    },
  }))
  const captionLink = { from_: 11, to_: 12, content: 'caption' }
  const sourceLink = { from_: 10, to_: 11, content: 'collects' }
  const contentLink = { from_: 11, to_: 13, content: 'content' }

  await extension.initialize()
  assert.equal(Resolver.getClass(TelegramAttachmentResolver.type), TelegramAttachmentResolver)
  assert.equal(Resolver.getClass(LegacyTelegramMessageResolver.type), LegacyTelegramMessageResolver)

  const archived = new TelegramAttachmentResolver(root, [sourceLink, contentLink, captionLink])
  assert.equal(
    await archived.getText({ context: 'lexical' }),
    '记录.pdf\napplication/pdf\ndocument'
  )
  assert.equal(find.mock.callCount(), 0)
  const solved = await archived.getSolvedContent()
  assert.equal(solved.contentId, 13)
  assert.equal(solved.caption.body, caption.content)
  assert.equal(solved.caption.text, '书架 & 图纸')
  assert.equal(solved.caption.format, 'html')

  const pending = new TelegramAttachmentResolver(root, [sourceLink])
  assert.equal((await pending.getSolvedContent({ materializeMissing: true })).contentId, null)
  assert.equal(delegate.mock.callCount(), 0)
  assert.equal(await pending.materializeAttachment(), 13)
  assert.deepEqual(delegate.mock.calls[0]?.arguments, [
    'extensions.telegram.attachment.materialize.v1',
    { body: { block: 11 } },
  ])

  const legacy = new LegacyTelegramMessageResolver(
    Block.parse({
      id: 17,
      resolver: LegacyTelegramMessageResolver.type,
      storage: null,
      content: JSON.stringify({
        message_id: 214,
        date: '2026-11-01T08:20:00+00:00',
        caption: '老照片',
        reply_to_message_id: 213,
        has_media: true,
        media_type: 'photo',
      }),
    })
  )
  assert.equal(await legacy.getText(), '老照片\n[photo]')
  assert.equal((await legacy.getSolvedContent()).reply_to_message_id, 213)

  await extension.dispose()
  assert.equal(Resolver.findClass(TelegramAttachmentResolver.type), undefined)
  assert.equal(Resolver.findClass(LegacyTelegramMessageResolver.type), undefined)
})
