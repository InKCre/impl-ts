import assert from 'node:assert/strict'
import { collectionSender, dbTest as test, expect } from './browser-extension-fixture'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { SignJWT } from 'jose'
import { WebMaterialClient } from '../../apps/webext/logic/collection/material'
import {
  textPart,
  contentPart,
  WEB_MATERIAL_RESOLVER,
  WEB_RECORD_RESOLVER,
} from '../../apps/webext/logic/collection/schema'
import {
  Block,
  DBAPIClient,
  TextResolver,
  HtmlResolver,
  MetaConfigSchema,
  WebPeerRuntime,
  signDatabaseToken,
} from '../../packages/core/dist/index.js'

test('material collection uses existing graph CRUD and byte storage without a web RPC', async ({
  db,
}) => {
  const token = await new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('inkcre-peer')
    .setAudience('inkcre-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(db.secret))
  const client = new WebMaterialClient(db.endpoint, async () => token)
  const source = {
    scope: 'graph-acceptance:' + crypto.randomUUID(),
    key: 'https://source.test/article?q=1',
    metadata: { title: '现场原文', url: 'https://source.test/article?q=1' },
  }
  const material = {
    title: '现场原文',
    url: source.key,
    captured_at: new Date().toISOString(),
    method: 'visible-dom',
    coverage: [],
  }
  const fixed = {
    request_id: crypto.randomUUID(),
    mode: 'fixed' as const,
    source,
    material,
    parts: [textPart('text', '主动保存原文')],
    note: '独立附注',
  }
  const partial = await client.blocks
    .insert({
      resolver: WEB_MATERIAL_RESOLVER,
      storage: null,
      content: JSON.stringify({
        key: fixed.request_id,
        ...fixed,
        parts: undefined,
        note: undefined,
      }),
    })
    .select()
    .single()
  expect(partial.error).toBeNull()
  const saved = await client.submit(fixed)
  expect(saved.source_id).toBe(partial.data!.id)
  expect(saved.root_id).toBe(saved.part_ids.body)
  expect((await client.read(partial.data!.id)).part_ids.body).toBe(saved.root_id)
  const read = await new WebMaterialClient(db.endpoint, async () => token).read(saved.root_id)
  expect(Buffer.from(read.parts[0]!.base64, 'base64').toString()).toBe('主动保存原文')
  expect(read.notes[0]!.text).toBe('独立附注')
  const text = await client.blocks.from().select().eq('id', saved.part_ids.body!).single()
  expect(await new TextResolver(Block.parse(text.data)).getText()).toBe('主动保存原文')
  const current = {
    ...fixed,
    request_id: crypto.randomUUID(),
    mode: 'current' as const,
    note: undefined,
  }
  const oldCurrent = await client.blocks
    .insert({
      resolver: WEB_MATERIAL_RESOLVER,
      storage: null,
      content: JSON.stringify({
        key: createHash('sha256')
          .update(JSON.stringify([source.scope, source.key]))
          .digest('hex'),
        ...current,
        parts: undefined,
      }),
    })
    .select('id')
    .single()
  const first = await client.submit(current)
  expect(first.source_id).toBe(oldCurrent.data!.id)
  const next = await client.submit({
    ...current,
    request_id: crypto.randomUUID(),
    parts: [textPart('text', '更新后的正文')],
  })
  expect(next.root_id).toBe(first.root_id)
  expect(
    Buffer.from((await client.read(saved.root_id)).parts[0]!.base64, 'base64').toString()
  ).toBe('主动保存原文')
  expect(Buffer.from((await client.read(next.root_id)).parts[0]!.base64, 'base64').toString()).toBe(
    '更新后的正文'
  )
  const bodyID = next.part_ids.body!
  const partRow = await client.relations
    .from()
    .select()
    .eq('from_', next.source_id!)
    .eq('content', 'extensions.web-collection.part.body')
    .single()
  await client.relations
    .update({ content: 'extensions.web-collection.part.text' })
    .eq('id', partRow.data!.id)
  const reference = await client.relations
    .insert({ from_: saved.root_id, to_: bodyID, content: 'synthetic-reference' })
    .select()
    .single()
  const frozen = JSON.stringify(current)
  const upgraded = await client.submit({
    ...current,
    request_id: crypto.randomUUID(),
    parts: [
      contentPart(
        'body',
        'html',
        '<h1>结构正文</h1><pre>keep\n  indent</pre><table><tr><td>A</td><td>12</td></tr></table>'
      ),
    ],
  })
  expect(upgraded.part_ids.body).toBe(bodyID)
  expect(
    (await client.relations.from().select().eq('id', partRow.data!.id).single()).data!.content
  ).toBe('extensions.web-collection.part.body')
  expect(
    (await client.relations.from().select().eq('id', reference.data!.id).single()).data!.to_
  ).toBe(bodyID)
  const body = (await client.read(upgraded.root_id)).parts[0]!
  expect(body.role).toBe('body')
  expect('format' in body && body.format).toBe('html')
  const projected = await new HtmlResolver(
    Block.parse({
      id: bodyID,
      storage: null,
      resolver: 'core.html.v1',
      content: Buffer.from(body.base64, 'base64').toString(),
    })
  ).getText()
  expect(projected).toContain('keep\n  indent')
  expect(projected).toContain('A\t12')
  const replay = await client.submit(current)
  expect(replay.part_ids.body).toBe(bodyID)
  expect(JSON.stringify(current)).toBe(frozen)
  expect(
    (
      await client.relations
        .from()
        .select()
        .eq('from_', replay.source_id!)
        .like('content', 'extensions.web-collection.part.%')
    ).data
  ).toHaveLength(1)
  const partialRead = await client.read(replay.root_id)
  expect('format' in partialRead.parts[0]! && partialRead.parts[0]!.format).toBe('text')
  expect(
    (await client.submit({ ...current, parts: [contentPart('body', 'html', '<p>重试正文</p>')] }))
      .part_ids.body
  ).toBe(bodyID)
  await client.relations
    .update({ content: 'extensions.web-collection.part.text' })
    .eq('from_', saved.source_id!)
    .eq('content', 'extensions.web-collection.part.body')
  const fixedRetry = await client.submit({
    ...fixed,
    material: { ...material, title: '不应覆盖' },
    parts: [textPart('text', '不应覆盖')],
  })
  expect(fixedRetry.part_ids.text).toBe(saved.part_ids.body)
  const retained = await client.read(saved.root_id)
  expect(retained.material!.title).toBe(material.title)
  expect(Buffer.from(retained.parts[0]!.base64, 'base64').toString()).toBe('主动保存原文')
  const incomplete = {
    ...fixed,
    request_id: crypto.randomUUID(),
    parts: [textPart('html', '<p>原材料</p>'), textPart('text', '冻结正文')],
  }
  const oldRoot = await client.blocks
    .insert({
      resolver: WEB_MATERIAL_RESOLVER,
      storage: null,
      content: JSON.stringify({
        key: incomplete.request_id,
        ...incomplete,
        parts: undefined,
        note: undefined,
      }),
    })
    .select()
    .single()
  const original = await client.blocks
    .insert({ resolver: 'core.html.v1', storage: null, content: '<p>原材料</p>' })
    .select()
    .single()
  await client.relations.insert({
    from_: oldRoot.data!.id,
    to_: original.data!.id,
    content: 'extensions.web-collection.part.html',
  })
  await expect(
    client.submit({ ...incomplete, parts: [contentPart('body', 'html', '<p>不同格式</p>')] })
  ).rejects.toThrow('原格式')
  expect((await client.relations.from().select().eq('from_', oldRoot.data!.id)).data).toHaveLength(
    1
  )
  const completed = await client.submit(incomplete)
  expect(completed.part_ids.html).toBe(original.data!.id)
  expect(completed.part_ids.text).toBeDefined()
  expect(
    (await client.blocks.from().select().eq('id', completed.part_ids.text!).single()).data!.resolver
  ).toBe('core.text.v1')
  const conflicting = await client.blocks
    .insert({ storage: null, resolver: 'core.text.v1', content: 'conflicting body' })
    .select()
    .single()
  const ambiguous = await client.relations
    .insert({
      from_: next.source_id!,
      to_: conflicting.data!.id,
      content: 'extensions.web-collection.part.text',
    })
    .select()
    .single()
  await expect(client.submit(current)).rejects.toThrow('歧义')
  await expect(client.read(next.root_id)).rejects.toThrow('歧义')
  await client.relations.from().delete().eq('id', ambiguous.data!.id)
  const record = {
    request_id: crypto.randomUUID(),
    mode: 'record' as const,
    source: { ...source, scope: source.scope + ':bookmarks', key: 'native-1' },
  }
  const recordSaved = await client.submit(record)
  expect(await client.hasMaterial(recordSaved.root_id)).toBe(false)
  const sibling = await client.submit({
    ...record,
    request_id: crypto.randomUUID(),
    source: {
      ...record.source,
      key: 'native-2',
      metadata: { ...record.source.metadata, folder: ['书签夹'], title: '名 " <img src=x> &quot;' },
    },
    note: '附注',
  })
  expect(sibling.root_id).not.toBe(recordSaved.root_id)
  const siblingRead = await client.read(sibling.root_id)
  expect(siblingRead.parts).toHaveLength(0)
  expect(siblingRead.notes[0]!.text).toBe('附注')
  expect(siblingRead.source.metadata).toEqual({
    ...record.source.metadata,
    folder: ['书签夹'],
    title: '名 " <img src=x> &quot;',
  })
  const siblingRow = (await client.blocks.from().select().eq('id', sibling.root_id).single()).data!
  expect(siblingRow.resolver).toBe('core.html.v1')
  expect(siblingRow.content).not.toContain('<img')
  expect(await new HtmlResolver(Block.parse(siblingRow)).getText()).toBe(
    '名 " <img src=x> &quot; (' + source.key + ')'
  )
  const oldRecord = await client.blocks
    .insert({
      resolver: WEB_RECORD_RESOLVER,
      storage: null,
      content: JSON.stringify({
        ...record,
        key: 'old',
        source: { ...record.source, key: 'old' },
      }),
    })
    .select()
    .single()
  expect((await client.read(oldRecord.data!.id)).source.key).toBe('old')
  await client.relations.insert({
    from_: oldRecord.data!.id,
    to_: oldRoot.data!.id,
    content: 'extensions.web-collection.material',
  })
  expect(await client.hasMaterial(oldRecord.data!.id)).toBe(true)
  const imported = await client.submit({
    ...fixed,
    request_id: crypto.randomUUID(),
    source: record.source,
  })
  expect(imported.source_id).toBe(recordSaved.root_id)
  expect(imported.root_id).toBe(imported.part_ids.body)
  expect(await client.hasMaterial(sibling.root_id)).toBe(false)
  expect(await client.hasMaterial(recordSaved.root_id)).toBe(true)
  const renamed = await client.submit({
    ...record,
    request_id: crypto.randomUUID(),
    source: { ...record.source, metadata: { ...record.source.metadata, title: '移动后的书签' } },
  })
  expect(renamed.root_id).toBe(recordSaved.root_id)
  expect((await client.read(renamed.root_id)).source.metadata.title).toBe('移动后的书签')
  const snapshot = {
    ...fixed,
    request_id: crypto.randomUUID(),
    source: { ...source, scope: source.scope + '-snapshot' },
    parts: [
      contentPart('original', 'html', '<p>原件</p>'),
      contentPart('body', 'html', '<p>提取稿</p>'),
    ],
  }
  const captured = await client.submit(snapshot)
  expect(captured.root_id).toBe(captured.part_ids.body)
  expect(captured.source_id).not.toBe(captured.root_id)
  const link = (await client.blocks.from().select().eq('id', captured.source_id!).single()).data!
  expect(link.resolver).toBe('core.html.v1')
  expect(await new HtmlResolver(Block.parse(link)).getText()).toBe('现场原文 (' + source.key + ')')
  const direct = (await client.blocks.from().select().eq('id', captured.root_id).single()).data!
  expect(direct).toMatchObject({ resolver: 'core.html.v1', content: '<p>提取稿</p>' })
  for (const id of [captured.source_id!, captured.part_ids.original!, captured.root_id]) {
    const view = await client.read(id)
    expect(view.root_id).toBe(captured.root_id)
    expect(view.part_ids).toEqual(captured.part_ids)
    expect(view.notes[0]!.text).toBe(snapshot.note)
    expect(view.material).toEqual(material)
  }
  expect(
    (
      await client.relations
        .from()
        .select('from_,to_')
        .eq('from_', captured.root_id)
        .eq('content', 'core.representation.original')
    ).data
  ).toEqual([{ from_: captured.root_id, to_: captured.part_ids.original }])
  const retried = await client.submit({
    ...snapshot,
    parts: [contentPart('body', 'text', '不要覆盖')],
  })
  expect(retried.root_id).toBe(captured.root_id)
  expect((await client.read(retried.root_id)).part_ids).toEqual(captured.part_ids)
  const second = await client.submit({ ...snapshot, request_id: crypto.randomUUID() })
  expect(second.root_id).not.toBe(captured.root_id)
  expect(second.part_ids.original).not.toBe(captured.part_ids.original)
  const live = { ...snapshot, mode: 'current' as const, note: undefined }
  const initial = await client.submit(live)
  const changed = await client.submit({
    ...live,
    request_id: crypto.randomUUID(),
    material: { ...material, title: '更新' },
    parts: [
      contentPart('original', 'html', '<p>另一份原件</p>'),
      contentPart('body', 'text', '新的正文'),
    ],
  })
  expect(changed.part_ids).toEqual(initial.part_ids)
  expect(changed.source_id).toBe(initial.source_id)
  expect((await client.read(initial.root_id)).material!.title).toBe('更新')
  const partialOriginal = await client.blocks.from().delete().eq('id', captured.part_ids.original!)
  expect(partialOriginal.error).toBeNull()
  expect((await client.read(captured.root_id)).parts).toHaveLength(1)
  const repaired = await client.submit(snapshot)
  expect(repaired.root_id).toBe(captured.root_id)
  expect((await client.read(repaired.root_id)).parts).toHaveLength(2)
  const pdf = Buffer.from('%PDF-1.4\noriginal bytes\n%%EOF')
  const pdfSaved = await client.submit({
    ...fixed,
    request_id: crypto.randomUUID(),
    note: undefined,
    storage_id: -4,
    parts: [{ role: 'pdf' as const, base64: pdf.toString('base64') }],
  })
  expect(pdfSaved.root_id).toBe(pdfSaved.part_ids.body)
  expect(Buffer.from((await client.read(pdfSaved.root_id)).parts[0]!.base64, 'base64')).toEqual(pdf)
})

test('PDF storage pool records the selected member and reads it after removal from the pool', async ({
  db,
}) => {
  const token = await new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('inkcre-peer')
    .setAudience('inkcre-api')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(db.secret))
  const provideToken = async () => token
  const client = new WebMaterialClient(db.endpoint, provideToken)
  const storages = new DBAPIClient('storages', undefined, 'inkcre', db.endpoint, provideToken)
  const types = new DBAPIClient('storage_types', undefined, 'inkcre', db.endpoint, provideToken)
  const registered = await types
    .from()
    .upsert(
      { id: 'writable_pool', description: 'PDF test pool', writable: true },
      { onConflict: 'id', ignoreDuplicates: true }
    )
  expect(registered.error).toBeNull()
  const otherMember = await storages.insert({ type: 'postgresql_binary' }).select().single()
  expect(otherMember.error).toBeNull()
  const pool = await storages
    .insert({ type: 'writable_pool', config: { storage_ids: [-4] } })
    .select()
    .single()
  expect(pool.error).toBeNull()
  const poolId = pool.data!.id
  const url = 'https://source.test/pool-document.pdf'
  const submitPdf = (pdf: Buffer, storageId = poolId) =>
    client.submit({
      request_id: crypto.randomUUID(),
      mode: 'fixed',
      storage_id: storageId,
      source: { scope: 'pool-test:' + crypto.randomUUID(), key: url, metadata: {} },
      material: {
        url,
        title: 'Pool PDF',
        captured_at: new Date().toISOString(),
        method: 'pdf',
        coverage: [],
      },
      parts: [{ role: 'body', format: 'pdf', base64: pdf.toString('base64') }],
    })

  const firstBytes = Buffer.from('%PDF-1.4\nfirst object\n%%EOF')
  const first = await submitPdf(firstBytes)
  const firstBlock = await client.blocks.from().select().eq('id', first.part_ids.body!).single()
  expect(firstBlock.data?.storage).toBe(-4)
  expect(JSON.parse(firstBlock.data!.content)).toHaveProperty('blob_id')

  const memberId = otherMember.data!.id
  const updated = await storages.update({ config: { storage_ids: [memberId] } }).eq('id', poolId)
  expect(updated.error).toBeNull()

  const secondBytes = Buffer.from('%PDF-1.4\nsecond object\n%%EOF')
  const second = await submitPdf(secondBytes)
  const secondBlock = await client.blocks.from().select().eq('id', second.part_ids.body!).single()
  expect(secondBlock.data?.storage).toBe(memberId)
  for (const [receipt, bytes] of [
    [first, firstBytes],
    [second, secondBytes],
  ] as const) {
    const read = await client.read(receipt.root_id)
    expect(Buffer.from(read.parts[0]!.base64, 'base64')).toEqual(bytes)
  }
  await expect(submitPdf(secondBytes, 2_147_483_647)).rejects.toMatchObject({
    name: 'APIError',
    status: 406,
  })
})

test('joining shares Web authentication and credential updates preserve this Peer', async ({
  db,
  page,
  extensionId,
}, testInfo) => {
  const meta = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: db.endpoint,
    INKCRE_JWT_SECRET: db.secret,
    INKCRE_PEER_ID: crypto.randomUUID(),
  })
  const web = await WebPeerRuntime.connect(meta, {
    defaultName: 'Web authentication check',
    applicationVersion: 'test',
  })
  try {
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    await expect(page.getByRole('heading', { name: '自动采集', exact: true })).toBeVisible()
    await page.getByLabel('信息库名称').fill('共同信息库')
    await page.getByLabel('PostgREST 地址').fill(meta.INKCRE_PGREST_URL + '/')
    await page.getByLabel('数据库 JWT 密钥').fill('synthetic-wrong-signing-key-not-a-real-secret')
    await page.getByRole('button', { name: '加入信息库', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('连接配置已保存。')
    await expect(page.getByRole('alert')).toContainText('PGRST301')
    const status = () =>
      page.evaluate(
        async () => (await chrome.runtime.sendMessage({ type: 'collection-status' })).value
      )
    expect((await status()).connections).toHaveLength(1)
    const joined = (await status()).connections[0]
    await page.getByRole('button', { name: '修改连接', exact: true }).click()
    await expect(page.getByLabel('数据库 JWT 密钥')).toHaveAttribute('type', 'password')
    await expect(page.getByLabel('数据库 JWT 密钥')).toHaveValue(
      'synthetic-wrong-signing-key-not-a-real-secret'
    )

    await page.getByLabel('数据库 JWT 密钥').fill(meta.INKCRE_JWT_SECRET)
    await page.getByRole('button', { name: '更新连接', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByLabel('本 Peer ID')).toBeVisible()
    expect((await status()).connections).toEqual([joined])
    expect(joined.peerId).not.toBe(meta.INKCRE_PEER_ID)
    expect(joined.url).toBe(meta.INKCRE_PGREST_URL)
    await expect(page.getByLabel('本 Peer ID')).toHaveText(joined.peerId)
    await page.setViewportSize({ width: 390, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    await page.screenshot({ path: testInfo.outputPath('joined-peer-narrow.png'), fullPage: true })

    await page.getByRole('button', { name: '修改连接', exact: true }).click()
    await expect(page.getByLabel('PostgREST 地址')).toBeEditable()
    await expect(page.getByLabel('数据库 JWT 密钥')).toHaveValue(meta.INKCRE_JWT_SECRET)
    await page.getByLabel('信息库名称').fill('更新后的信息库名称')
    await page.getByRole('button', { name: '更新连接', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('连接配置已保存。')
    const updated = (await status()).connections
    expect(updated).toHaveLength(1)
    expect(updated[0]).toMatchObject({
      id: joined.id,
      peerId: joined.peerId,
      name: '更新后的信息库名称',
    })
    await expect(page.getByLabel('本 Peer ID')).toHaveText(joined.peerId)
    await page.getByRole('button', { name: '修改连接', exact: true }).click()
    await expect(page.getByLabel('数据库 JWT 密钥')).toHaveValue(meta.INKCRE_JWT_SECRET)
    await page.getByLabel('PostgREST 地址').fill('http://127.0.0.1:1')
    await page.getByRole('button', { name: '更新连接', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('连接配置已保存。')
    expect((await status()).connections[0]).toMatchObject({
      id: joined.id,
      peerId: joined.peerId,
      url: 'http://127.0.0.1:1',
    })
    await page.getByRole('button', { name: '修改连接', exact: true }).click()
    await expect(page.getByLabel('数据库 JWT 密钥')).toHaveValue(meta.INKCRE_JWT_SECRET)
    await page.getByLabel('PostgREST 地址').fill(meta.INKCRE_PGREST_URL)
    await page.getByRole('button', { name: '更新连接', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally {
    web.runtime.stop()
  }
})

test('WebExt renews only when opted in and preserves opt-out across upgrades', async ({
  db,
  page,
  extensionId,
  restartContext,
}) => {
  const optionsURL = `chrome-extension://${extensionId}/options.html`
  const renewalSwitch = (options: typeof page) =>
    options.getByRole('switch', { name: '自动续约 Peer 租约' })
  await page.goto(optionsURL)
  await expect(renewalSwitch(page)).not.toBeChecked()
  await page.getByLabel('PostgREST 地址').fill(db.endpoint)
  await page.getByLabel('数据库 JWT 密钥').fill(db.secret)
  await page.getByRole('button', { name: '加入信息库', exact: true }).click()
  const peerId = await page.getByLabel('本 Peer ID').textContent()
  const token = await signDatabaseToken(db.secret)
  const expiry = async () => {
    const response = await fetch(`${db.endpoint}/peers?id=eq.${peerId}&select=lease_expires_at`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(response.ok).toBe(true)
    const [peer] = (await response.json()) as { lease_expires_at: string | null }[]
    return peer?.lease_expires_at
  }
  await expect.poll(expiry).toBeNull()

  await renewalSwitch(page).click()
  await expect(renewalSwitch(page)).toBeChecked()
  const optedIn = await (await restartContext()).newPage()
  await optedIn.goto(optionsURL)
  await expect.poll(expiry).toEqual(expect.any(String))
  const lastLease = await expiry()
  const message = collectionSender(optedIn)
  const { config } = await message({ type: 'collection-status' })
  const version = await optedIn.evaluate(() => chrome.runtime.getManifest().version)
  await renewalSwitch(optedIn).click()
  await expect(renewalSwitch(optedIn)).not.toBeChecked()
  // A popup opened before opt-out can submit a capture setting using its older snapshot.
  await message({ type: 'collection-settings', settings: { ...config, paused: true } })

  const nextVersion = version.replace(/\d+$/, (patch) => String(Number(patch) + 1))
  const upgraded = await (await restartContext({ version: nextVersion })).newPage()
  await upgraded.goto(optionsURL)
  await expect(renewalSwitch(upgraded)).not.toBeChecked()
  await collectionSender(upgraded)({
    type: 'collection-check-connection',
    connectionId: config.activeConnectionId,
  })
  expect(await expiry()).toBe(lastLease)
})

test('native bookmarks, history and PDF import preserve content and partial progress', async ({
  db,
  page: initialPage,
  context,
  extensionId,
}) => {
  test.setTimeout(120_000)
  const articleText = '本次浏览的正文。'
  let page = initialPage
  let peerRequests = 0
  let broken = true
  let sourceAuthentication = 0
  let denyPDFUpload = false
  let forbidPDFRefetch = false
  let blockedPDFRequests = 0
  let laterRequests = 0
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n'
  const server = createServer(async (request, response) => {
    if (request.url?.startsWith('/database')) {
      if (/\/peers\b|\/rpc\/(register|renew)/.test(request.url)) {
        peerRequests++
        response.writeHead(500).end('Peer presence temporarily unavailable')
        return
      }
      if (denyPDFUpload && request.url.endsWith('/rpc/create_storage_blob')) {
        response
          .writeHead(403, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ message: '测试存储暂不可写' }))
        return
      }
      const body: Buffer[] = []
      for await (const chunk of request) body.push(Buffer.from(chunk))
      const upstream = await fetch(db.endpoint + request.url.slice('/database'.length), {
        method: request.method,
        headers: Object.fromEntries(
          Object.entries(request.headers).filter(
            ([name]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(name)
          )
        ) as Record<string, string>,
        body: ['GET', 'HEAD'].includes(request.method!) ? undefined : Buffer.concat(body),
      })
      const bytes = Buffer.from(await upstream.arrayBuffer())
      response.writeHead(
        upstream.status,
        Object.fromEntries(
          [...upstream.headers].filter(
            ([name]) =>
              !['connection', 'content-length', 'content-encoding', 'transfer-encoding'].includes(
                name
              )
          )
        )
      )
      response.end(bytes)
      return
    }
    if (request.headers.authorization) sourceAuthentication++
    if (request.url === '/later') laterRequests++
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/article' }).end()
      return
    }
    if (request.url === '/document.pdf' || request.url === '/blocked.pdf') {
      if (request.url === '/blocked.pdf') {
        blockedPDFRequests++
        if (forbidPDFRefetch) {
          response.writeHead(410).end()
          return
        }
      }
      response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf)
      return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (request.url === '/broken' && broken) {
      response.writeHead(404).end('<p>not found</p>')
      return
    }
    if (request.url === '/login') {
      response.end('<title>登录</title><input type="password"><p>请登录后继续</p>')
      return
    }
    response.end(
      `<title>导入样本</title><form hidden><input type="password"></form><article><h1>阅读材料</h1><p>${articleText}</p><p>${'可重新解释的来源正文。'.repeat(80)}</p></article>`
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    let message = collectionSender(page)
    await message({
      type: 'collection-connect',
      connection: {
        name: '隔离验收库',
        url: origin + '/database',
        secret: db.secret,
        storageId: -4,
      },
    })
    const target = (await message({ type: 'collection-status' })).config.activeConnectionId
    const folderId = await page.evaluate(async (url) => {
      const api = chrome.bookmarks
      const folder = await api.create({ title: 'InKCre synthetic import' })
      for (const path of ['/redirect', '/login', '/broken', '/document.pdf'])
        await api.create({ parentId: folder.id, title: path, url: url + path })
      return folder.id
    }, origin)
    async function preview(kind: 'bookmarks' | 'history', selectedFolder = folderId) {
      return message({
        type: 'collection-preview-import',
        options: {
          kind,
          folder: kind === 'bookmarks' ? selectedFolder : '',
          since: Date.now() - 60_000,
          until: Date.now() + 1000,
          site: '127.0.0.1',
          minVisits: 0,
          fetchContent: true,
        },
      })
    }
    async function finish(id: string, action: string | null = 'start') {
      if (action) await message({ type: 'collection-control-import', id, action })
      await expect
        .poll(
          async () => {
            return (await message({ type: 'collection-status' })).imports.find(
              (run) => run.id === id
            )?.state
          },
          { timeout: 25_000 }
        )
        .toBe('completed')
      const run = (await message({ type: 'collection-status' })).imports.find(
        (run) => run.id === id
      )
      assert.ok(run)
      return run
    }
    const batch = await preview('bookmarks')
    await message({ type: 'collection-control-import', id: batch.id, action: 'start' })
    await page.close()
    const worker = context.serviceWorkers()[0]!
    await expect
      .poll(
        () =>
          worker.evaluate(async (id) => {
            const db = await new Promise<IDBDatabase>((resolve) => {
              const request = indexedDB.open('inkcre-webext-collection')
              request.onsuccess = () => resolve(request.result)
            })
            try {
              return await new Promise<string>((resolve) => {
                const request = db.transaction('imports').objectStore('imports').get(id)
                request.onsuccess = () => resolve(request.result?.state)
              })
            } finally {
              db.close()
            }
          }, batch.id),
        { timeout: 25_000 }
      )
      .toBe('completed')
    expect(peerRequests).toBe(1)
    page = await context.newPage()
    message = collectionSender(page)
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    const first = await finish(batch.id, null)
    expect(first.counts).toMatchObject({ records: 4, content: 2 })
    expect(first.failuresCount).toBe(2)
    broken = false
    const retried = await finish(batch.id, 'retry')
    expect(retried.counts).toMatchObject({ records: 4, content: 3 })
    expect(retried.failuresCount).toBe(1)
    const repeated = await finish((await preview('bookmarks')).id)
    expect(repeated.counts.existing).toBe(3)
    await page.evaluate(async (url) => {
      await chrome.history.deleteAll()
      await chrome.history.addUrl({ url: url + '/history' })
    }, origin)
    expect((await finish((await preview('history')).id)).counts.content).toBe(1)
    const pdfItem = (await message({ type: 'collection-status' })).items.find(
      (item) => item.importId === batch.id && item.url === origin + '/document.pdf' && item.receipt
    )
    assert.ok(pdfItem?.receipt)
    const storedPdf = await message({
      type: 'collection-read',
      connectionId: target,
      blockId: pdfItem.receipt.root_id,
    })
    expect(Buffer.from(storedPdf.parts[0]!.base64, 'base64').toString()).toBe(pdf)
    const blockedFolder = await page.evaluate(async (url) => {
      const api = chrome.bookmarks
      const folder = await api.create({ title: 'PDF retry fixture' })
      await api.create({ parentId: folder.id, title: '已取得的 PDF', url: url + '/blocked.pdf' })
      return folder.id
    }, origin)
    denyPDFUpload = true
    const interrupted = await preview('bookmarks', blockedFolder)
    await message({ type: 'collection-control-import', id: interrupted.id, action: 'start' })
    await expect
      .poll(
        async () => {
          return (await message({ type: 'collection-status' })).imports.find(
            (run) => run.id === interrupted.id
          )?.state
        },
        { timeout: 25_000 }
      )
      .toBe('paused')
    const paused = await message({ type: 'collection-status' })
    const blocked = paused.items.find(
      (item) => item.importId === interrupted.id && item.state === 'blocked'
    )
    assert.ok(blocked)
    expect(paused.imports.find((run) => run.id === interrupted.id)).toMatchObject({
      remainingCount: 1,
      counts: { records: 1, content: 0 },
      error: expect.stringContaining('403'),
    })
    denyPDFUpload = false
    forbidPDFRefetch = true
    await message({ type: 'collection-retry', id: blocked.id })
    const resumed = await finish(interrupted.id, null)
    expect(resumed.counts).toMatchObject({ records: 1, content: 1 })
    expect(resumed.failuresCount).toBe(0)
    expect(blockedPDFRequests).toBe(1)
    const recovered = (await message({ type: 'collection-status' })).items.find(
      (item) => item.id === blocked.id
    )
    expect(recovered?.state).toBe('confirmed')

    // One failed fetch, one blocked upload and one untouched bookmark in the same run.
    const mixedFolder = await page.evaluate(async (url) => {
      const api = chrome.bookmarks
      const folder = await api.create({ title: 'Independent retry scopes' })
      for (const path of ['/broken', '/blocked.pdf', '/later'])
        await api.create({ parentId: folder.id, title: path, url: url + path })
      return folder.id
    }, origin)
    broken = true
    forbidPDFRefetch = false
    denyPDFUpload = true
    const mixed = await preview('bookmarks', mixedFolder)
    const readRun = async () =>
      (await message({ type: 'collection-status' })).imports.find((run) => run.id === mixed.id)
    await message({ type: 'collection-control-import', id: mixed.id, action: 'start' })
    await expect.poll(readRun, { timeout: 25_000 }).toMatchObject({
      state: 'paused',
      failuresCount: 1,
      remainingCount: 2,
      counts: { records: 2, content: 0 },
    })
    const interruptedRun = await readRun()
    assert.ok(interruptedRun && 'requestId' in interruptedRun)
    const { requestId } = interruptedRun
    broken = false
    forbidPDFRefetch = true
    denyPDFUpload = false
    await page.reload()
    const runCard = page.getByRole('article').filter({ hasText: '书签 · 3 条' })
    await runCard.getByRole('button', { name: '只重试需补采的条目' }).click()
    await expect.poll(readRun, { timeout: 25_000 }).toMatchObject({
      state: 'paused',
      requestId,
      failuresCount: 0,
      remainingCount: 2,
      counts: { records: 2, content: 1 },
    })
    const blockedCard = page
      .getByRole('article')
      .filter({ hasText: '需要处理' })
      .filter({ hasText: '/blocked.pdf' })
    expect(laterRequests).toBe(0)
    await page.reload()
    await blockedCard.getByRole('button', { name: '重试', exact: true }).click()
    await expect.poll(readRun, { timeout: 25_000 }).toMatchObject({
      state: 'paused',
      remainingCount: 1,
      counts: { records: 2, content: 2 },
    })
    expect(laterRequests).toBe(0)
    const items = (await message({ type: 'collection-status' })).items
    expect(items.find((item) => item.id === requestId)?.state).toBe('confirmed')
    expect(items.some((item) => item.url === origin + '/later')).toBe(false)
    await runCard.getByRole('button', { name: '继续', exact: true }).click()
    expect((await finish(mixed.id, null)).counts).toMatchObject({ records: 3, content: 3 })
    expect(laterRequests).toBe(1)
    expect(blockedPDFRequests).toBe(2)
    expect(sourceAuthentication).toBe(0)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('automatic observation reuses current material and preserves manual saves', async ({
  db,
  context,
  page,
  extensionId,
}) => {
  test.setTimeout(120_000)
  let articleText = '本次浏览的正文。'
  let broken = true
  let sourceAuthentication = 0
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n'
  const server = createServer((request, response) => {
    if (request.headers.authorization) sourceAuthentication++
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/article' }).end()
      return
    }
    if (request.url === '/document.pdf') {
      response.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf)
      return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (request.url === '/broken' && broken) {
      response.writeHead(404).end('<p>not found</p>')
      return
    }
    if (request.url === '/login') {
      response.end('<title>登录</title><input type="password"><p>请登录后继续</p>')
      return
    }
    response.end(
      `<title>导入样本</title><article><h1>阅读材料</h1><p>${articleText}</p><p>${'可重新解释的来源正文。'.repeat(80)}</p></article>`
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const source = await context.newPage()
    await source.goto(origin + '/article')
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    const message = collectionSender(page)
    await message({
      type: 'collection-connect',
      connection: {
        name: '隔离验收库',
        url: db.endpoint,
        secret: db.secret,
        storageId: -4,
      },
    })
    const target = (await message({ type: 'collection-status' })).config.activeConnectionId
    await source.bringToFront()
    await message({ type: 'collection-enable-origin', origin })
    let currentId: number | undefined
    await expect
      .poll(
        async () => {
          const status = await message({ type: 'collection-status' })
          const item = status.items.find((item) => item.automatic && item.state === 'confirmed')
          currentId = item?.receipt?.root_id
          return !!currentId
        },
        { timeout: 20_000 }
      )
      .toBe(true)
    const sourceTab = await page.evaluate(
      async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id,
      origin + '/article'
    )
    assert.ok(sourceTab)
    const fixedId = await message({
      type: 'collection-save',
      kind: 'page',
      note: '主动留下的附注',
      tabId: sourceTab,
      expectedURL: origin + '/article',
    })
    await expect
      .poll(
        async () =>
          (await message({ type: 'collection-status' })).items.find((item) => item.id === fixedId)
            ?.state
      )
      .toBe('confirmed')
    const fixedRoot = (await message({ type: 'collection-status' })).items.find(
      (item) => item.id === fixedId
    )?.receipt?.root_id
    assert.ok(fixedRoot)
    articleText = '重新访问后变化的正文。'
    await source
      .locator('article p')
      .first()
      .evaluate((node, value) => {
        node.textContent = value
      }, articleText)
    await page.bringToFront()
    await source.bringToFront()
    await expect
      .poll(
        async () => {
          const read = await message({
            type: 'collection-read',
            connectionId: target,
            blockId: currentId!,
          })
          return read.parts.some(
            (part) =>
              part.role === 'body' &&
              Buffer.from(part.base64, 'base64').toString().includes(articleText)
          )
        },
        { timeout: 40_000 }
      )
      .toBe(true)
    const fixed = await message({
      type: 'collection-read',
      connectionId: target,
      blockId: fixedRoot,
    })
    expect(
      Buffer.from(fixed.parts.find((part) => part.role === 'body')!.base64, 'base64').toString()
    ).toContain('本次浏览的正文。')
    expect(fixed.notes[0]!.text).toBe('主动留下的附注')
    await source.evaluate(() => {
      history.pushState({}, '', '/next')
      document.querySelector('article p')!.textContent = 'SPA 导航后的正文。'
    })
    await expect
      .poll(
        async () => {
          const status = await message({ type: 'collection-status' })
          if (
            status.items.some(
              (item) =>
                item.automatic && item.url === origin + '/next' && item.state === 'confirmed'
            )
          )
            return 'confirmed'
          return JSON.stringify({
            errors: status.tabErrors,
            items: status.items.map((item) => ({
              url: item.url,
              state: item.state,
              error: item.error,
            })),
            visibility: await source.evaluate(() => document.visibilityState),
          })
        },
        { timeout: 20_000 }
      )
      .toBe('confirmed')
    await source.evaluate(() => history.replaceState({}, '', '/article'))
    const settings = (await message({ type: 'collection-status' })).config
    await message({ type: 'collection-settings', settings: { ...settings, paused: true } })
    await source.evaluate(() => {
      const range = document.createRange()
      range.selectNodeContents(document.querySelector('article p')!)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
    })
    const manual = await message({
      type: 'collection-save',
      kind: 'selection',
      note: '选区附注',
      tabId: sourceTab,
      expectedURL: origin + '/article',
    })
    await expect
      .poll(
        async () =>
          (await message({ type: 'collection-status' })).items.find((item) => item.id === manual)
            ?.state
      )
      .toBe('confirmed')
    expect(sourceAuthentication).toBe(0)
    const whilePaused = await message({
      type: 'collection-save',
      kind: 'page',
      note: '',
      tabId: sourceTab,
      expectedURL: origin + '/article',
    })
    await expect
      .poll(
        async () =>
          (await message({ type: 'collection-status' })).items.find(
            (item) => item.id === whilePaused
          )?.state
      )
      .toBe('confirmed')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('restored automatic work can pause without blocking a manual excerpt', async ({
  db,
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  const message = collectionSender(page)
  const target = await message({
    type: 'collection-connect',
    connection: {
      name: '隔离验收库',
      url: db.endpoint,
      secret: db.secret,
      storageId: -4,
    },
  })
  const config = (await message({ type: 'collection-status' })).config
  await message({
    type: 'collection-settings',
    settings: { ...config, paused: true, origins: ['http://127.0.0.1'] },
  })
  const pending = Array.from({ length: 4 }, (_, index) => {
    const id = crypto.randomUUID()
    const url = `http://127.0.0.1/restored-${index}`
    return {
      id,
      connectionId: target,
      createdAt: Date.now() - 10_000 + index,
      automatic: true,
      url,
      state: index ? 'pending' : 'sending',
      command: {
        request_id: id,
        mode: 'current',
        source: { scope: 'restored:' + config.profileId, key: url, metadata: { url } },
        material: {
          title: '已接纳的自动观察',
          url,
          method: 'visible-dom',
          captured_at: new Date().toISOString(),
          coverage: [],
        },
        parts: [textPart('text', '恢复后的当前材料')],
      },
    }
  })
  await page.evaluate(
    (items) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('inkcre-webext-collection')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('outbox', 'readwrite')
          for (const item of items) tx.objectStore('outbox').put(item, item.id)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
        }
      }),
    pending
  )
  const manual = await message({
    type: 'collection-save-draft',
    draft: {
      text: '暂停时主动保存的摘录',
      url: 'https://source.test/manual',
      title: '手动摘录',
      captured_at: new Date().toISOString(),
    },
    note: '',
  })
  await expect
    .poll(
      async () =>
        (await message({ type: 'collection-status' })).items.find((item) => item.id === manual)
          ?.state
    )
    .toBe('confirmed')
  const held = (await message({ type: 'collection-status' })).items.filter((item) =>
    pending.some((entry) => entry.id === item.id)
  )
  expect(held).toHaveLength(4)
  expect(held.every((item) => item.state !== 'confirmed')).toBe(true)
  await message({
    type: 'collection-settings',
    settings: { ...config, paused: false, origins: ['http://127.0.0.1'] },
  })
  await expect
    .poll(
      async () => {
        await message({ type: 'collection-wake' })
        return (await message({ type: 'collection-status' })).items.filter(
          (item) => pending.some((entry) => entry.id === item.id) && item.state === 'confirmed'
        ).length
      },
      { timeout: 20_000 }
    )
    .toBe(4)
})

test('stalled registration and failed batches do not block local edits or other materials', async ({
  db,
  page,
  extensionId,
}) => {
  let registrationRequests = 0
  let failedRequests = 0
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/peers')) {
      registrationRequests++
      return
    }
    failedRequests++
    response
      .writeHead(500, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ message: 'offline fixture' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const offline = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    const message = collectionSender(page)
    await page.getByLabel('PostgREST 地址').fill(offline)
    await page.getByLabel('数据库 JWT 密钥').fill(db.secret)
    await page.getByRole('button', { name: '加入信息库', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('连接配置已保存。')
    await expect.poll(() => registrationRequests).toBe(1)
    await page.reload()
    await page.getByRole('button', { name: '修改连接', exact: true }).click()
    await page.getByLabel('信息库名称').fill('离线时也可修改')
    await page.getByRole('button', { name: '更新连接', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('连接配置已保存。')
    const held = (await message({ type: 'collection-status' })).connections[0]
    assert.ok(held)
    expect(held.name).toBe('离线时也可修改')
    expect(registrationRequests).toBe(1)
    const online = await message({
      type: 'collection-connect',
      connection: {
        name: '可用连接',
        url: db.endpoint,
        secret: db.secret,
        storageId: -4,
      },
    })
    const pending = Array.from({ length: 4 }, (_, index) => {
      const id = crypto.randomUUID()
      const url = `https://source.test/queue-${index}`
      return {
        id,
        connectionId: index < 3 ? held.id : online,
        createdAt: Date.now() + index,
        automatic: false,
        url,
        state: 'pending',
        command: {
          request_id: id,
          mode: 'record',
          source: { scope: 'queue-failure-test', key: id, metadata: { url } },
        },
      }
    })
    await page.evaluate(
      (items) =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('inkcre-webext-collection')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const tx = db.transaction('outbox', 'readwrite')
            for (const item of items) tx.objectStore('outbox').put(item, item.id)
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onabort = () => reject(tx.error)
          }
        }),
      pending
    )
    await message({ type: 'collection-wake' })
    await expect
      .poll(
        async () =>
          (await message({ type: 'collection-status' })).items.find(
            (item) => item.id === pending[3]!.id
          )?.state
      )
      .toBe('confirmed')
    expect(failedRequests).toBe(3)
    await message({
      type: 'collection-connect',
      connectionId: held.id,
      connection: {
        ...held,
        url: db.endpoint,
        secret: db.secret,
      },
    })
    await expect
      .poll(
        async () =>
          (await message({ type: 'collection-status' })).items.filter(
            (item) => pending.some((entry) => entry.id === item.id) && item.state === 'confirmed'
          ).length
      )
      .toBe(4)
    const updated = (await message({ type: 'collection-status' })).connections.find(
      (item) => item.id === held.id
    )
    expect(updated?.peerId).toBe(held.peerId)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('extension retains an incomplete graph and continues after browser restart', async ({
  db,
  context,
  page,
  extensionId,
  restartContext,
}) => {
  test.setTimeout(120_000)
  const { endpoint, secret } = db
  let rejectAuthentication = false
  let dropAfterCommit = ''
  let holdSubmissions = false
  let publicAuthHeaders = 0
  const sourceRequests: string[] = []
  const server = createServer(async (request, response) => {
    const url = request.url ?? '/'
    if (url.startsWith('/database')) {
      if (rejectAuthentication) {
        response
          .writeHead(401, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ code: 'PGRST301', message: 'No suitable key or wrong key type' }))
        return
      }
      if (holdSubmissions && request.method !== 'GET') {
        response.destroy()
        return
      }
      const body: Buffer[] = []
      for await (const chunk of request) body.push(Buffer.from(chunk))
      const upstream = await fetch(endpoint + url.slice('/database'.length), {
        method: request.method,
        headers: Object.fromEntries(
          Object.entries(request.headers).filter(
            ([name]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(name)
          )
        ) as Record<string, string>,
        body: ['GET', 'HEAD'].includes(request.method!) ? undefined : Buffer.concat(body),
      })
      const bytes = Buffer.from(await upstream.arrayBuffer())
      if (
        dropAfterCommit &&
        upstream.ok &&
        request.method === 'POST' &&
        (url.includes(dropAfterCommit) || Buffer.concat(body).toString().includes(dropAfterCommit))
      ) {
        dropAfterCommit = ''
        holdSubmissions = true
        response.destroy()
        return
      }
      response.writeHead(
        upstream.status,
        Object.fromEntries(
          [...upstream.headers].filter(
            ([name]) =>
              !['connection', 'content-length', 'content-encoding', 'transfer-encoding'].includes(
                name
              )
          )
        )
      )
      response.end(bytes)
      return
    }
    if (request.headers.authorization) publicAuthHeaders++
    sourceRequests.push(url)
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    if (url === '/frame') {
      response.end('<p>同源框架里的正文</p>')
      return
    }
    if (url === '/login') {
      response.end('<title>登录</title><input type="password"><p>请登录</p>')
      return
    }
    response.end(
      `<!doctype html><html><head><title>现场页面</title></head><body><main><h1>已加载的正文</h1><p id="quote" contenteditable="false">需要留下的原句。</p><a href="#part">文内目录</a><h2 id="part">章节</h2><table><tr><th>名称</th><th>数值</th></tr><tr><td>A</td><td>12</td></tr></table><pre><code>&lt;node&gt;&amp; value\n  indented</code></pre><p onmouseover="window.readerExecuted=true">事件边界</p><img src="/reader-resource" alt="已取得图片地址"><div id="shadow"></div><iframe src="/frame"></iframe><textarea>未提交草稿不要保存</textarea><input type="password" value="private-password"><div contenteditable>编辑中的秘密</div></main><script>document.querySelector('#shadow').attachShadow({mode:'open'}).innerHTML='<p>Shadow DOM 正文</p>';window.fixtureExecuted=true;</script></body></html>`
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as { port: number }
  const origin = `http://127.0.0.1:${address.port}`
  try {
    const source = await context.newPage()
    await source.goto(origin + '/article')
    await page.goto(`chrome-extension://${extensionId}/options.html`)
    await page.getByLabel('PostgREST 地址').fill(`${origin}/database`)
    await page.getByLabel('数据库 JWT 密钥').fill(secret)
    await page.getByRole('button', { name: '加入信息库', exact: true }).click()
    await expect(page.getByLabel('本 Peer ID')).toBeVisible({ timeout: 60_000 })
    const sourceTabId = await page.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({})
      return tabs.find((tab: { url?: string }) => tab.url === url)?.id as number
    }, origin + '/article')
    expect(sourceTabId).toBeGreaterThan(0)
    rejectAuthentication = true
    const saved = await page.evaluate(
      async (input) =>
        chrome.runtime.sendMessage({
          type: 'collection-save',
          kind: 'page',
          note: '我的附注',
          tabId: input.id,
          expectedURL: input.url,
        }),
      { id: sourceTabId, url: origin + '/article' }
    )
    expect(saved.ok).toBe(true)
    const requestId = saved.value as string
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const response = await chrome.runtime.sendMessage({
            type: 'collection-status',
          })
          return response.value.items.find((item: { id: string }) => item.id === id)
        }, requestId)
      )
      .toMatchObject({ state: 'blocked', error: expect.stringContaining('PGRST301') })
    rejectAuthentication = false
    dropAfterCommit = '/blocks'
    await page.evaluate(
      async (id) => chrome.runtime.sendMessage({ type: 'collection-retry', id }),
      requestId
    )
    await expect.poll(() => holdSubmissions, { timeout: 25_000 }).toBe(true)
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const response = await chrome.runtime.sendMessage({
            type: 'collection-status',
          })
          return response.value.items.find((item: { id: string }) => item.id === id)?.state
        }, requestId)
      )
      .toBe('sending')
    const restored = await restartContext()
    let worker = restored.serviceWorkers()[0]
    worker ??= await restored.waitForEvent('serviceworker')
    expect(worker).toBeTruthy()
    const recovered = await restored.newPage()
    await recovered.goto(`chrome-extension://${extensionId}/options.html`)
    const held = await recovered.evaluate(async () =>
      chrome.runtime.sendMessage({ type: 'collection-status' })
    )
    expect(held.value.items.some((item: { id: string }) => item.id === requestId)).toBe(true)
    const originalTarget = held.value.items.find(
      (item: { id: string }) => item.id === requestId
    ).connectionId
    const switched = await recovered.evaluate(
      async (connection) => chrome.runtime.sendMessage({ type: 'collection-connect', connection }),
      { name: '另一个信息库连接', url: endpoint, secret, storageId: -4 }
    )
    expect(switched.ok).toBe(true)
    expect(switched.value).not.toBe(originalTarget)
    // Lose the acknowledgement again, this time after the final note has been linked.
    dropAfterCommit = 'extensions.web-collection.note'
    holdSubmissions = false
    await recovered.evaluate(async () => chrome.runtime.sendMessage({ type: 'collection-wake' }))
    await expect.poll(() => holdSubmissions, { timeout: 25_000 }).toBe(true)
    holdSubmissions = false
    await recovered.evaluate(async () => chrome.runtime.sendMessage({ type: 'collection-wake' }))
    await expect
      .poll(
        () =>
          recovered.evaluate(async (id) => {
            const response = await chrome.runtime.sendMessage({
              type: 'collection-status',
            })
            const item = response.value.items.find((item: { id: string }) => item.id === id)
            return item ? { state: item.state, error: item.error } : null
          }, requestId),
        { timeout: 25_000 }
      )
      .toMatchObject({ state: 'confirmed' })
    const afterSwitch = await recovered.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'collection-status' })
    )
    expect(afterSwitch.value.config.activeConnectionId).toBe(switched.value)
    expect(
      afterSwitch.value.items.find((item: { id: string }) => item.id === requestId).connectionId
    ).toBe(originalTarget)
    sourceRequests.length = 0
    await recovered.getByRole('button', { name: '读取已保存材料' }).click()
    const reader = recovered.getByRole('article', { name: '已保存材料' })
    const bodyReader = reader.frameLocator('iframe')
    await expect(bodyReader.locator('body')).toContainText('需要留下的原句。')
    await expect(bodyReader.locator('body')).toContainText('Shadow DOM 正文')
    await expect(bodyReader.locator('body')).toContainText('同源框架里的正文')
    await expect(reader).toContainText('我的附注')
    await expect(bodyReader.locator('body')).not.toContainText('未提交草稿不要保存')
    await expect(bodyReader.locator('body')).not.toContainText('private-password')
    await expect(bodyReader.locator('body')).not.toContainText('编辑中的秘密')
    expect(
      await recovered.evaluate(() => Reflect.get(globalThis, 'fixtureExecuted'))
    ).toBeUndefined()
    await expect(bodyReader.locator('table')).toContainText('名称数值A12')
    expect(await bodyReader.locator('pre').textContent()).toContain('<node>& value\n  indented')
    await bodyReader.getByText('事件边界').dispatchEvent('mouseover')
    expect(
      await bodyReader.locator('body').evaluate(() => Reflect.get(window, 'readerExecuted'))
    ).toBeUndefined()
    await expect(bodyReader.locator('img,[src]')).toHaveCount(0)
    await expect(bodyReader.getByRole('link', { name: '已取得图片地址' })).toHaveAttribute(
      'href',
      origin + '/reader-resource'
    )
    expect(sourceRequests).not.toContain('/reader-resource')
    await bodyReader.getByRole('link', { name: '文内目录' }).click()
    await expect(bodyReader.getByRole('heading', { name: '章节', exact: true })).toBeVisible()
    expect(
      await bodyReader.locator('body').evaluate(() => {
        const target = document.getElementById(decodeURIComponent(location.hash.slice(1)))
        return { url: location.href.split('#')[0], target: target?.textContent }
      })
    ).toEqual({ url: 'about:srcdoc', target: '章节' })

    const jwt = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('inkcre-peer')
      .setAudience('inkcre-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret))
    const anotherPeer = new WebMaterialClient(endpoint, async () => jwt)
    const receipt = afterSwitch.value.items.find(
      (item: { id: string }) => item.id === requestId
    ).receipt
    expect(receipt.root_id).toBe(receipt.part_ids.body)
    const links = await anotherPeer.blocks
      .from()
      .select('id')
      .like('content', `<a data-inkcre-web="fixed:${requestId}"%`)
    expect(links.data).toEqual([{ id: receipt.source_id }])
    const captures = await anotherPeer.relations
      .from()
      .select()
      .eq('from_', receipt.source_id)
      .like('content', 'extensions.web-collection.capture.%')
    expect(captures.data).toHaveLength(1)
    expect(captures.data![0]!.to_).toBe(receipt.root_id)
    const shared = await anotherPeer.read(receipt.root_id)
    expect(shared.notes.map((note) => note.text)).toEqual(['我的附注'])
    const original = shared.parts.find((part) => part.role === 'original')!
    const deletion = await anotherPeer.blocks.from().delete().eq('id', original.id)
    expect(deletion.error).toBeNull()
    const independent = await new WebMaterialClient(endpoint, async () => jwt).read(receipt.root_id)
    const body = independent.parts.find((part) => part.role === 'body')!
    expect('format' in body && body.format).toBe('html')
    expect(Buffer.from(body.base64, 'base64').toString()).toContain('需要留下的原句。')
    expect(independent.parts.some((part) => part.role === 'original')).toBe(false)
    expect(publicAuthHeaders).toBe(0)
    await recovered.screenshot({ path: 'test-results/webext-material-reader.png', fullPage: true })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
