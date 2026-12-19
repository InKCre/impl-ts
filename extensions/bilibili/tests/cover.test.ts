import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { BrowserAccess, DBAPIClient, decodeBlockFileContent, ImageResolver } from '@inkcre/core'
import { CoverArchive, coverAddress, readCoverBytes } from '../src/cover.ts'
import { resolverTypes } from '../src/schema.ts'

const address = 'https://i0.hdslb.com/bfs/archive/cover.jpg'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQoUAAAAASUVORK5CYII=',
  'base64'
)

function response(
  options: { url?: string; status?: number; mediaType?: string; length?: number } = {}
) {
  return {
    url: () => options.url ?? address,
    status: () => options.status ?? 200,
    headers: () => ({
      'content-type': options.mediaType ?? 'image/png',
      'content-length': String(options.length ?? png.byteLength),
    }),
    content: async () => Uint8Array.from(png),
  }
}

void test('only a complete, bounded image from the saved Bilibili CDN address can be written', async () => {
  assert.equal(coverAddress(address.replace('https:', 'http:')), address)
  assert.equal(coverAddress(address.replace('i0.hdslb.com', 'i0.hdslb.com.example.test')), null)
  assert.equal(coverAddress('https://i0.hdslb.com/login'), null)
  for (const invalid of [
    { status: 206 },
    { url: 'https://another.example/cover.png' },
    { mediaType: 'text/html' },
    { length: 5 * 1024 * 1024 },
  ]) {
    const page = { goto: async () => response(invalid) } as Parameters<typeof readCoverBytes>[0]
    await assert.rejects(readCoverBytes(page, address))
  }
})

void test('save through a pool, then read the image from the actual member when the browser and pool are gone', async (t) => {
  const blocks = [
    {
      id: 10,
      content: JSON.stringify({ aid: '123', cover_url: address }),
      resolver: resolverTypes.video,
      storage: null as number | null,
    },
  ]
  const relations: { id: number; from_: number; to_: number; content: string }[] = []
  const physical = new Map<string, Buffer>()
  const storageRows = [
    { id: 6, type: 'writable_pool', nickname: '测试池', config: { storage_ids: [3] } },
    {
      id: 3,
      type: 'webdav',
      nickname: '成员',
      config: { endpoint: '', username: 'fixture', password: 'fixture' },
    },
    { id: 4, type: 'unavailable', nickname: '无对应驱动', config: {} },
  ]
  const tables = {
    blocks,
    relations,
    storages: storageRows,
    storage_types: [
      { id: 'webdav', writable: true },
      { id: 'writable_pool', writable: true },
      { id: 'unavailable', writable: true },
    ],
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://fixture.invalid')
    if (url.pathname.startsWith('/vfs/')) {
      if (req.method === 'PUT') {
        assert.equal(req.headers['if-none-match'], '*')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk)
        physical.set(url.pathname, Buffer.concat(chunks))
        res.writeHead(201).end()
        return
      }
      const content = physical.get(url.pathname)
      res.writeHead(content ? 200 : 404).end(content)
      return
    }
    const table = url.pathname.slice(1) as keyof typeof tables
    const rows = tables[table]
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const row = { ...JSON.parse(Buffer.concat(chunks).toString()), id: rows.length + 10 }
      rows.push(row)
      res.writeHead(201).end(JSON.stringify(row))
      return
    }
    const filtered = rows.filter((row) =>
      Object.entries(row).every(([key, value]) => {
        const filter = url.searchParams.get(key)
        if (filter?.startsWith('eq.')) return String(value) === filter.slice(3)
        if (filter === 'is.null') return value === null
        return true
      })
    )
    const body = req.headers.accept?.includes('vnd.pgrst.object') ? filtered[0] : filtered
    res.end(JSON.stringify(body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  storageRows[1]!.config.endpoint = `${endpoint}/vfs/`

  const navigation = t.mock.method(BrowserAccess, 'withPage', async (_options, operation) => {
    return operation({ goto: async () => response() })
  })
  const token = async () => 'fixture'
  const writer = new CoverArchive(endpoint, token)
  assert.deepEqual(
    (await writer.storage.listTargets())
      .map(({ id }) => id)
      .sort((first, second) => first - second),
    [3, 6]
  )
  const id = await writer.save(10, 6, 'fixture-browser')
  const rawBlock = blocks.find((row) => row.id === id)!
  assert.equal(rawBlock.storage, 3)
  assert.equal(rawBlock.resolver, ImageResolver.type)
  const stored = decodeBlockFileContent(rawBlock)
  assert.deepEqual(stored?.fileMetadata, {
    media_type: 'image/png',
    size: png.byteLength,
    origin: 'inkcre/bilibili',
  })
  assert.deepEqual(physical.get(`/vfs/${stored?.pointer}`), png)
  assert.equal(navigation.mock.callCount(), 1)

  storageRows.shift()
  navigation.mock.mockImplementation(async () => {
    throw new Error('Browser offline')
  })
  const reader = new CoverArchive(endpoint, token)
  assert.equal(await reader.find(10), id)
  assert.equal(await reader.save(10, 6, 'fixture-browser'), id)
  const db = new DBAPIClient('blocks', undefined, 'inkcre', endpoint, token)
  const { data } = await db.from().select().eq('id', id).single().throwOnError()
  assert.deepEqual(await reader.storage.getRawContent(data), Uint8Array.from(png))
  assert.equal(physical.size, 1)
  assert.equal(navigation.mock.callCount(), 1)
})
