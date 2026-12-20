import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BrowserAccess,
  configStore,
  MetaConfigSchema,
  WebPeerRuntime,
} from '../../packages/core/dist/index.js'

void test('failed settings storage keeps the current connection and stops the candidate', async (t) => {
  const current = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: 'https://one.example',
    INKCRE_JWT_SECRET: 'fixture-one',
  })
  await configStore.initializeMeta({
    name: 'read-only-for-test',
    read: async () => current,
    write: async () => {
      throw new Error('fixture disk full')
    },
  })
  const activeConnection = configStore.connectionSettings.activeConnectionId
  const candidate = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: 'https://two.example',
    INKCRE_JWT_SECRET: 'fixture-two',
  })
  const stop = t.mock.fn()
  t.mock.method(WebPeerRuntime, 'connect', async () => ({
    runtime: { stop },
    peer: { config: {} },
  }))

  await assert.rejects(
    configStore.connectAndSave(candidate, {}, { id: crypto.randomUUID(), name: 'Work' }),
    /fixture disk full/
  )
  assert.equal(stop.mock.callCount(), 1)
  assert.equal(configStore.connectionSettings.activeConnectionId, activeConnection)
  assert.equal(configStore.metaConfig.INKCRE_PEER_ID, current.INKCRE_PEER_ID)
  assert.equal(configStore.metaConfig.INKCRE_PGREST_URL, current.INKCRE_PGREST_URL)
})

void test('a selected connection survives an invalid legacy copy', async () => {
  const id = crypto.randomUUID()
  const config = MetaConfigSchema.parse({ INKCRE_PGREST_URL: 'https://active.example' })
  await configStore.initializeMeta({
    name: 'saved-connections',
    read: async () => ({
      INKCRE_PEER_ID: 'obsolete',
      activeConnectionId: id,
      connections: [{ id, name: 'Active', config }],
    }),
    write: async () => {},
  })
  assert.equal(configStore.metaConfig.INKCRE_PEER_ID, config.INKCRE_PEER_ID)
})

void test('an invalid Peer config cannot overwrite the saved connection', async (t) => {
  const current = MetaConfigSchema.parse({ INKCRE_PGREST_URL: 'https://one.example' })
  const write = t.mock.fn()
  await configStore.initializeMeta({ name: 'original', read: async () => current, write })
  const stop = t.mock.fn()
  t.mock.method(WebPeerRuntime, 'connect', async () => ({
    runtime: { stop },
    peer: { config: { peer_http_timeout_ms: -1 } },
  }))
  const next = MetaConfigSchema.parse({ INKCRE_PGREST_URL: 'https://two.example' })
  await assert.rejects(configStore.connectAndSave(next, {}), /peer_http_timeout_ms/)
  assert.equal(stop.mock.callCount(), 1)
  assert.equal(write.mock.callCount(), 0)
  assert.equal(configStore.metaConfig.INKCRE_PEER_ID, current.INKCRE_PEER_ID)
})

void test('only a missing browser identity is persisted, once, including legacy settings', async (t) => {
  let saved = { future: 42 }
  const write = t.mock.fn(async (value) => {
    saved = value
  })
  const adapter = { name: 'browser', read: async () => saved, write }
  const load = () => configStore.initializeMeta(adapter, { persistPeerIds: true })
  await load()
  const id = configStore.metaConfig.INKCRE_PEER_ID
  assert.deepEqual(saved, { future: 42, INKCRE_PEER_ID: id })
  await load()
  assert.equal(configStore.metaConfig.INKCRE_PEER_ID, id)

  saved = { client_id: id, INKCRE_PGREST_URL: 'https://one.example', INKCRE_JWT_SECRET: 'one' }
  await load()
  const connection = configStore.connectionSettings.activeConnectionId
  await load()
  assert.equal(configStore.connectionSettings.activeConnectionId, connection)
  assert.equal(configStore.metaConfig.INKCRE_PEER_ID, id)
  assert.equal(write.mock.callCount(), 1)
})

void test('binding changes cannot overwrite an unreadable browser list', (t) => {
  const binding = {
    provider: crypto.randomUUID(),
    instance: crypto.randomUUID(),
    extensionVersion: '1',
    name: 'one',
    protocol: 1,
  }
  const other = { ...binding, provider: crypto.randomUUID(), name: 'two' }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let saved = null
  let readable = true
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem() {
        if (!readable) throw new Error('storage unavailable')
        return saved
      },
      setItem(_key, value) {
        saved = value
      },
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  Object.assign(configStore.metaConfig, {
    INKCRE_PEER_ID: crypto.randomUUID(),
    INKCRE_PGREST_URL: 'https://one.example',
  })
  BrowserAccess.bind(binding)
  const initial = saved
  readable = false
  assert.throws(() => BrowserAccess.bind(other), /绑定/)
  assert.equal(saved, initial)
  readable = true
  saved = '['
  assert.throws(() => BrowserAccess.unbind(other.provider), /绑定/)
  assert.equal(saved, '[')
  saved = initial
  BrowserAccess.bind(other)
  assert.deepEqual(BrowserAccess.bindings(), [binding, other])
})
