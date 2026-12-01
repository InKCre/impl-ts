import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import ts from 'typescript'

const source = await readFile(
  new URL('../../apps/webext/logic/collection/outbox.ts', import.meta.url),
  'utf8'
)
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})

class DatabaseFailure extends Error {
  constructor(status) {
    super(`HTTP ${status}`)
    this.status = status
  }
}

// Run the real dispatcher with isolated persistence and submission boundaries.
function fixture(failure) {
  const command = {
    request_id: 'captured-request',
    mode: 'fixed',
    source: { scope: 'saved-page', key: 'https://source.test/page', metadata: {} },
    parts: [{ slot: 'body', content: 'captured material' }],
  }
  const target = { id: 'original-target', url: 'https://database.test' }
  let item = {
    id: command.request_id,
    connectionId: target.id,
    createdAt: 1,
    state: 'pending',
    automatic: false,
    url: command.source.key,
    command,
  }
  const submitted = []
  const receipt = { request_id: command.request_id }
  const modules = {
    '@inkcre/web-collection': {},
    'wxt/browser': {},
    './permissions': {},
    './store': {
      outbox: async () => [structuredClone(item)],
      outboxItem: async (id) => (id === item.id ? structuredClone(item) : undefined),
      updateOutbox: async (value) => {
        item = structuredClone(value)
      },
      connection: async (id) => {
        assert.equal(id, target.id)
        return target
      },
    },
    './database': {
      DatabaseFailure,
      materialClient: (connection) => {
        assert.equal(connection, target)
        return {
          submit: async (value) => {
            submitted.push(structuredClone(value))
            if (submitted.length === 1) throw failure
            return receipt
          },
        }
      },
    },
  }
  const exports = {}
  compileFunction(outputText, ['require', 'exports'])((name) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`)
    return modules[name]
  }, exports)
  return { ...exports, current: () => item, command, target, submitted, receipt }
}

for (const failure of [
  new DatabaseFailure(408),
  new DatabaseFailure(429),
  new DatabaseFailure(503),
  new Error('offline'),
]) {
  void test(`${failure.message} retries on the next wake with the original request and material`, async () => {
    const run = fixture(failure)
    const attempted = new Set()
    assert.equal(await run.deliverBatch(attempted), 1)
    assert.equal(run.current().state, 'sending')
    assert.equal(run.current().id, run.command.request_id)
    assert.equal(run.current().connectionId, run.target.id)
    assert.deepEqual(run.current().command, run.command)
    assert.equal(run.current().error, failure.message)
    assert.equal(await run.deliverBatch(attempted), 0)
    assert.equal(run.submitted.length, 1)

    assert.equal(await run.deliverBatch(new Set()), 1)
    assert.deepEqual(run.submitted, [run.command, run.command])
    assert.equal(run.current().id, run.command.request_id)
    assert.equal(run.current().connectionId, run.target.id)
    assert.equal(run.current().state, 'confirmed')
    assert.deepEqual(run.current().receipt, run.receipt)
    assert.equal(run.current().command, undefined)
    assert.equal(run.current().error, undefined)
  })
}

for (const status of [400, 401, 403, 404, 409, 422]) {
  void test(`HTTP ${status} keeps the original material blocked for manual recovery`, async () => {
    const run = fixture(new DatabaseFailure(status))
    assert.equal(await run.deliverBatch(new Set()), 1)
    assert.equal(run.current().state, 'blocked')
    assert.equal(run.current().id, run.command.request_id)
    assert.equal(run.current().connectionId, run.target.id)
    assert.deepEqual(run.current().command, run.command)
    assert.equal(await run.deliverBatch(new Set()), 0)
    assert.deepEqual(run.submitted, [run.command])
  })
}

const importOutput = ts.transpileModule(
  await readFile(new URL('../../apps/webext/logic/collection/imports.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText
const requireWebExt = createRequire(new URL('../../apps/webext/package.json', import.meta.url))

void test('import controls and receipt recovery read known keys without loading unrelated payloads', async () => {
  const target = {
    id: crypto.randomUUID(),
    connectionId: crypto.randomUUID(),
    kind: 'bookmarks',
    scope: 'fixture',
    state: 'paused',
    fetchContent: true,
    remaining: [{ key: 'target', url: 'https://source.test/page', title: 'Target', metadata: {} }],
    failures: [],
    counts: { total: 1, records: 1, content: 0, existing: 0 },
    stage: 'content-wait',
    requestId: crypto.randomUUID(),
  }
  const unrelated = {
    ...target,
    id: crypto.randomUUID(),
    state: 'paused',
    requestId: crypto.randomUUID(),
    remaining: [{ ...target.remaining[0], metadata: { body: 'x'.repeat(1_000_000) } }],
  }
  const runs = new Map([
    [target.id, target],
    [unrelated.id, unrelated],
  ])
  const pending = {
    id: target.requestId,
    state: 'blocked',
    error: 'temporary rejection',
    command: { request_id: target.requestId, parts: [{ content: 'frozen PDF' }] },
  }
  const receipts = new Map([
    [target.requestId, pending],
    [unrelated.requestId, { id: unrelated.requestId, command: { content: 'y'.repeat(1_000_000) } }],
  ])
  const reads = []
  const exports = {}
  const modules = {
    zod: requireWebExt('zod'),
    'wxt/browser': {},
    './database': {},
    './fetch': {
      fetchMaterial: async () => assert.fail('a frozen payload must not be fetched again'),
    },
    './outbox': {
      coordinate: (run) => run(),
      queueSubmission: async () => assert.fail('a frozen payload must not be queued again'),
    },
    './store': {
      transaction: async (_stores, _mode, run) =>
        run({
          objectStore: () => ({
            get(id) {
              reads.push(['imports', id])
              return structuredClone(runs.get(id))
            },
            getAll() {
              reads.push(['imports', '*'])
              return structuredClone([...runs.values()])
            },
            put(value, id) {
              runs.set(id, structuredClone(value))
            },
          }),
        }),
      idbResult: async (result) => result,
      outboxItem: async (id) => {
        reads.push(['outbox', id])
        return structuredClone(receipts.get(id))
      },
      updateOutbox: async (value) => receipts.set(value.id, structuredClone(value)),
    },
  }
  compileFunction(importOutput, ['require', 'exports'])((name) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`)
    return modules[name]
  }, exports)

  await exports.changeImport(target.id, 'resume')
  assert.deepEqual(reads.splice(0), [
    ['imports', target.id],
    ['outbox', target.requestId],
  ])
  const resumed = receipts.get(target.requestId)
  assert.equal(resumed.state, 'pending')
  assert.deepEqual(resumed.command, pending.command)

  // The dispatcher confirms the original request, then importStep consumes that receipt.
  receipts.set(target.requestId, { ...resumed, state: 'confirmed' })
  assert.equal(await exports.importStep(), true)
  assert.deepEqual(reads.splice(0), [
    ['imports', '*'],
    ['outbox', target.requestId],
    ['imports', target.id],
  ])
  assert.equal(runs.get(target.id).state, 'completed')
  assert.equal(runs.get(target.id).counts.content, 1)
  assert.deepEqual(runs.get(unrelated.id), unrelated)
  assert.equal(await exports.importStep(), false)

  await assert.rejects(exports.changeImport(crypto.randomUUID(), 'resume'), /导入任务不存在/)
  reads.length = 0
  runs.set(target.id, { ...target, stage: 'record', requestId: undefined })
  await exports.changeImport(target.id, 'start')
  assert.deepEqual(reads, [['imports', target.id]])

  const missingReceipt = crypto.randomUUID()
  runs.set(target.id, { ...target, state: 'running', requestId: missingReceipt })
  assert.equal(await exports.importStep(), true)
  assert.equal(runs.get(target.id).counts.content, 0)
  assert.match(runs.get(target.id).failures[0].error, /本机提交记录缺失/)
})

const collectionOutput = ts.transpileModule(
  await readFile(new URL('../../apps/webext/logic/collection/runtime.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText

void test('automatic script synchronization compares definitions and reads permission in queue order', async () => {
  const pattern = 'https://source.test/*'
  const origin = 'https://source.test'
  let granted = true
  const config = { origins: [origin], paused: false }
  let registered = {
    id: 'inkcre-auto-collection',
    matches: [pattern],
    js: ['/content-scripts/collection.js'],
    runAt: 'document_start',
  }
  const changes = []
  let holdRegistration
  let registeredStart
  const started = new Promise((resolve) => {
    registeredStart = resolve
  })
  const hold = new Promise((resolve) => {
    holdRegistration = resolve
  })
  let failRegistration = false
  const browser = {
    permissions: { contains: async () => granted },
    scripting: {
      getRegisteredContentScripts: async () => (registered ? [registered] : []),
      unregisterContentScripts: async () => {
        assert.ok(registered)
        changes.push('remove')
        registered = undefined
      },
      registerContentScripts: async ([script]) => {
        assert.equal(registered, undefined)
        changes.push('register')
        registeredStart()
        await hold
        if (failRegistration) throw new Error('permission changed during registration')
        registered = script
      },
    },
  }
  const exports = {}
  compileFunction(collectionOutput, ['require', 'exports'])(
    (name) =>
      ({
        'wxt/browser': { browser },
        './permissions': { siteMatchPattern: (url) => url + '/*' },
        './store': { settings: async () => structuredClone(config) },
      })[name] ?? {},
    exports
  )
  const reconcile = exports.syncAutomaticScripts

  const upgrading = reconcile()
  await started
  granted = false
  const revoking = reconcile()
  holdRegistration()
  await Promise.all([upgrading, revoking])
  assert.deepEqual(changes.splice(0), ['remove', 'register', 'remove'])
  assert.equal(registered, undefined)

  granted = true
  failRegistration = true
  await assert.rejects(reconcile(), /permission changed during registration/)
  failRegistration = false
  await reconcile()
  assert.deepEqual(changes.splice(0), ['register', 'register'])
  assert.equal(registered.runAt, 'document_idle')
  registered.js = ['/content-scripts/collection.js']
  config.paused = true
  config.origins.push(origin)
  await reconcile()
  assert.deepEqual(changes, [])
})
