import assert from 'node:assert/strict'
import test from 'node:test'
import { configStore, MetaConfigSchema, WebPeerRuntime } from '../../packages/core/dist/index.js'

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
