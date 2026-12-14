import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'
import { propertyPrefix } from '../../src/graph-content.ts'

async function setup(t: TestContext) {
  const corePath = fileURLToPath(new URL('../../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('../..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  t.after(() => vite.close())

  return {
    core: await vite.ssrLoadModule(corePath),
    resolvers: await vite.ssrLoadModule('/src/resolver.ts'),
  }
}

void test('a contact reads its photo from the writable member in the Block', async (t) => {
  const samples = JSON.parse(
    readFileSync(new URL('./fixtures/semantic-graph.json', import.meta.url), 'utf8')
  )
  const contact = samples.find((sample: { kind: string }) => sample.kind === 'contact')
  const photo = contact.properties.find((field: { binary: boolean }) => field.binary)
  const { core, resolvers } = await setup(t)
  const { Block, configStore } = core
  const { ContactResolver } = resolvers
  const db = 'https://database.example.invalid'
  const endpoint = 'https://storage.example.invalid/attachments/'
  const pointer = 'd81fa30f-e5cb-4f81-9d7a-51acfd00109e'
  const blobPointer = JSON.stringify({ blob_id: pointer })
  configStore.metaConfig.INKCRE_PGREST_URL = db
  configStore.metaConfig.INKCRE_JWT_SECRET = 'local-test-secret'
  const root = Block.parse({
    id: 100,
    storage: null,
    resolver: ContactResolver.type,
    content: JSON.stringify({ href: 'contact.vcf', remainder: contact.remainder }),
  })
  const relation = {
    from_: root.id,
    to_: photo.id,
    content: propertyPrefix + JSON.stringify(photo.link),
  }

  const configs = {
    postgresql_binary: {},
    webdav: { endpoint, username: 'test', password: 'test' },
    s3: { endpoint, region: 'us-east-1', access_key_id: 'test', secret_access_key: 'test' },
    http: {},
  }
  for (const [type, config] of Object.entries(configs)) {
    await t.test(type, async (t) => {
      const isPostgres = type === 'postgresql_binary'
      const storageId = isPostgres ? -4 : 37
      const blobUrl = isPostgres ? `${db}/rpc/read_storage_blob` : `${endpoint}${pointer}`
      const storage = { id: storageId, type, nickname: null, config }
      const block = {
        id: photo.id,
        storage: storageId,
        resolver: 'core.image.v1',
        content: isPostgres ? blobPointer : pointer,
      }
      let reads = 0
      t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        const url = new URL(request.url)
        if (url.origin === db && url.pathname === '/blocks') {
          assert.equal(url.searchParams.get('id'), `in.(${photo.id})`)
          return Response.json([block])
        }
        if (url.origin === db && url.pathname === '/storages') {
          assert.equal(url.searchParams.get('id'), `eq.${storageId}`)
          return Response.json(storage)
        }
        if (url.origin === db && url.pathname === '/configs') return Response.json([])
        if (url.origin === db && url.pathname === '/logs')
          return new Response(null, { status: 201 })
        assert.equal(request.url, blobUrl)
        assert.equal(request.method, isPostgres ? 'POST' : 'GET')
        if (isPostgres) assert.equal(await request.text(), blobPointer)
        reads++
        return new Response(Buffer.from(photo.value, 'base64'))
      })

      const resolver = new ContactResolver(root, [relation])
      if (type === 'http') {
        await assert.rejects(resolver.getSolvedContent(), /requires writable storage/)
        assert.equal(reads, 0)
        return
      }
      const result = await resolver.getSolvedContent()
      assert.equal(result.kind, 'contact')
      assert.equal(result.photo, `data:image/jpeg;base64,${photo.value}`)
      assert.equal(reads, 1)
    })
  }
})

void test('calendar search uses local fields and default reading still solves the graph', async (t) => {
  const { core, resolvers } = await setup(t)
  const wire = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ProtocolOnly//EN',
    'BEGIN:VTODO',
    'UID:task@example.org',
    'SUMMARY:InKC',
    ' re\\, review',
    'DESCRIPTION:notes\\nroom\\;B',
    'DTSTART;TZID=Asia/Hong_Kong:20261214T100000',
    'DUE:20261214T120000Z',
    'STATUS:COMPLETED',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,FR',
    'EXDATE:20261221T020000Z,20261225T020000Z',
    'ATTENDEE;CN="Lin: Lan":mailto:lin@example.org',
    'RELATED-TO:unrelated',
    'ATTACH;VALUE=BINARY;ENCODING=BASE64:YWJj',
    'BEGIN:VALARM',
    'DESCRIPTION:alarm-only',
    'END:VALARM',
    'END:VTODO',
    'BEGIN:VTODO',
    'UID:task@example.org',
    'RECURRENCE-ID:20261228T020000Z',
    'SUMMARY:exception',
    'END:VTODO',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  const { LegacyCalendarResolver, CalendarResolver } = resolvers
  for (const Resolver of [LegacyCalendarResolver, CalendarResolver]) {
    const legacy = Resolver === LegacyCalendarResolver
    const root = core.Block.parse({
      id: 10,
      storage: null,
      resolver: Resolver.type,
      content: JSON.stringify({
        href: 'fixture.ics',
        [legacy ? 'text' : 'remainder']: wire,
        nextcloud: legacy
          ? undefined
          : {
              collection_url: 'https://sync.invalid/cal/',
              collection_path: 'cal',
              href: 'fixture.ics',
              job_id: 12345,
            },
      }),
    })
    const resolver = new Resolver(root)
    const edges = t.mock.method(resolver, 'getRelations', async () => [])
    const lexical = await resolver.getText({ context: 'lexical' })
    assert.equal(edges.mock.callCount(), 0)
    assert.equal(
      lexical,
      'task@example.org\nInKCre, review\nnotes\nroom;B\nAsia/Hong_Kong\n' +
        '20261214T100000\n20261214T120000Z\nCOMPLETED\nFREQ=WEEKLY;BYDAY=MO,FR\n' +
        '20261221T020000Z,20261225T020000Z\nLin: Lan\nmailto:lin@example.org\n' +
        'task@example.org\n20261228T020000Z\nexception'
    )
    const full = await resolver.getText()
    assert.match(full, /PRODID:-\/\/ProtocolOnly/)
    assert.match(full, /DESCRIPTION:alarm-only/)
    assert.doesNotMatch(full, /sync.invalid|12345/)
    assert.equal(edges.mock.callCount(), legacy ? 0 : 1)
  }
})
