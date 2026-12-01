import assert from 'node:assert/strict'
import test from 'node:test'
import {
  configStore,
  MetaConfigSchema,
  PeerConfigSchema,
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

void test('invalid candidate Peer config leaves saved and published settings intact', async (t) => {
  const current = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: 'https://one.example',
    INKCRE_JWT_SECRET: 'fixture-one',
  })
  const activeConnectionId = crypto.randomUUID()
  const persisted = {
    ...current,
    activeConnectionId,
    connections: [{ id: activeConnectionId, name: 'Current', config: current }],
  }
  const write = t.mock.fn()
  await configStore.initializeMeta({
    name: 'settings-fixture',
    read: async () => persisted,
    write,
  })
  configStore.peerConfig = PeerConfigSchema.parse({ peer_http_timeout_ms: 1200 })
  const previous = {
    connections: configStore.connectionSettings,
    meta: configStore.metaConfig,
    peer: configStore.peerConfig,
  }

  const stop = t.mock.fn()
  t.mock.method(WebPeerRuntime, 'connect', async () => ({
    runtime: { stop },
    peer: { config: { peer_http_timeout_ms: 'invalid' } },
  }))
  const candidate = MetaConfigSchema.parse({
    INKCRE_PGREST_URL: 'https://two.example',
    INKCRE_JWT_SECRET: 'fixture-two',
  })
  const entry = { id: crypto.randomUUID(), name: 'Imported', config: candidate }

  await assert.rejects(
    configStore.connectAndSave(candidate, {}, entry, {
      activeConnectionId: entry.id,
      connections: [entry],
    }),
    (error) => configStore.error === error && error.issues[0].path[0] === 'peer_http_timeout_ms'
  )
  assert.equal(write.mock.callCount(), 0)
  assert.equal(stop.mock.callCount(), 1)
  assert.equal(configStore.connectionSettings, previous.connections)
  assert.equal(configStore.metaConfig, previous.meta)
  assert.equal(configStore.peerConfig, previous.peer)
})
