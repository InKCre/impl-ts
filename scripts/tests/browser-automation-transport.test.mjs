import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import ts from 'typescript'

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url))
const { ExtensionTransport } = await import(
  pathToFileURL(require.resolve('puppeteer-core/internal/cdp/ExtensionTransport.js')).href
)

void test('ExtensionTransport close awaits native detach and removes its event listener', async () => {
  const original = globalThis.chrome
  const listeners = new Set()
  let completeDetach
  const detached = new Promise((resolve) => {
    completeDetach = resolve
  })
  const calls = []
  globalThis.chrome = {
    debugger: {
      attach: async (target) => calls.push(['attach', target]),
      detach: (target) => {
        calls.push(['detach', target])
        return detached
      },
      onEvent: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener),
      },
    },
  }
  try {
    const transport = await ExtensionTransport.connectTab(42)
    assert.equal(listeners.size, 1)
    let finished = false
    const closing = transport.close()
    assert.ok(closing instanceof Promise)
    void closing.then(() => {
      finished = true
    })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(finished, false)
    assert.equal(listeners.size, 0)
    completeDetach()
    await closing
    assert.equal(finished, true)
    assert.deepEqual(calls, [
      ['attach', { tabId: 42 }],
      ['detach', { tabId: 42 }],
    ])
  } finally {
    globalThis.chrome = original
  }
})

void test('ExtensionTransport close exposes detach failure to the session owner', async () => {
  const original = globalThis.chrome
  const listeners = new Set()
  globalThis.chrome = {
    debugger: {
      attach: async () => undefined,
      detach: async () => {
        throw new Error('native detach failed')
      },
      onEvent: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener),
      },
    },
  }
  try {
    const transport = await ExtensionTransport.connectTab(1)
    await assert.rejects(transport.close(), /native detach failed/)
    assert.equal(listeners.size, 0)
  } finally {
    globalThis.chrome = original
  }
})

const requireWebExt = createRequire(new URL('../../apps/webext/package.json', import.meta.url))

async function compile(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.env.CHROME', 'true'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  return (modules) => {
    const exports = {}
    compileFunction(outputText, ['require', 'exports'])((name) => {
      assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`)
      return modules[name]
    }, exports)
    return exports
  }
}

const protocol = (await compile('../../packages/core/src/browser-automation/protocol.ts'))({
  zod: requireWebExt('zod'),
})
const compileRuntime = await compile('../../apps/webext/logic/browser-automation/runtime.ts')

function event() {
  const listeners = new Set()
  return {
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    fire: (...args) => {
      for (const listener of listeners) listener(...args)
    },
    count: () => listeners.size,
  }
}

async function withSessionFixture(run) {
  const original = globalThis.chrome
  const origin = 'https://web.test'
  const instance = crypto.randomUUID()
  const provider = crypto.randomUUID()
  const client = crypto.randomUUID()
  const tab = { id: 41, url: 'https://source.test/page' }
  const tabs = new Map([[tab.id, tab]])
  const attached = new Set()
  const calls = []
  const replies = []
  const failure = { attach: false, detach: false, remove: false, check: false }
  const storageKey = 'inkcre-browser-automation-v1'
  let stored = {
    instance,
    grants: [
      { origin, provider },
      { origin, provider: crypto.randomUUID() },
    ],
  }
  let afterAttach
  const browser = {
    storage: {
      local: {
        get: async (key) => ({ [key]: structuredClone(stored) }),
        set: async (values) => {
          stored = structuredClone(values[storageKey])
        },
      },
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
    },
    permissions: { contains: async () => true, onRemoved: event() },
    tabs: {
      query: async () => [...tabs.values()],
      update: async (id) => tabs.get(id),
      create: async ({ url }) => {
        const created = { id: 42, url }
        tabs.set(created.id, created)
        return created
      },
      remove: async (id) => {
        calls.push(['remove', id])
        if (failure.remove) throw new Error('native remove failed')
        tabs.delete(id)
        attached.delete(id)
      },
    },
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '1' }),
      onMessage: event(),
      onConnect: event(),
    },
    debugger: {
      onEvent: event(),
      onDetach: event(),
      attach: async ({ tabId }) => {
        calls.push(['attach', tabId])
        if (failure.attach) throw new Error('native attach failed')
        attached.add(tabId)
        await afterAttach?.(tabId)
      },
      detach: async ({ tabId }) => {
        calls.push(['detach', tabId])
        if (failure.detach) throw new Error('native detach failed')
        attached.delete(tabId)
        browser.debugger.onDetach.fire({ tabId })
      },
      getTargets: async () =>
        [...tabs].map(([tabId]) => ({ tabId, attached: attached.has(tabId) })),
    },
  }
  const port = {
    name: protocol.BROWSER_AUTOMATION_PORT,
    sender: { id: browser.runtime.id, url: origin, frameId: 0, tab: { id: 1 } },
    onMessage: event(),
    onDisconnect: event(),
    postMessage: (message) => replies.push(message),
  }
  globalThis.chrome = browser
  try {
    const { initializeBrowserAutomation, revokeAutomation } = compileRuntime({
      zod: requireWebExt('zod'),
      'wxt/browser': { browser },
      'puppeteer-core/internal/cdp/ExtensionTransport.js': { ExtensionTransport },
      '@inkcre/core': protocol,
      '../collection/store': {
        connections: async () => {
          if (failure.check) throw new Error('authorization check failed')
          return [{ peerId: provider, name: 'Fixture' }]
        },
      },
      '../collection/permissions': { siteMatchPattern: (origin) => origin + '/*' },
    })
    initializeBrowserAutomation()
    browser.runtime.onConnect.fire(port)
    async function request(operation, parameters = {}) {
      const id = crypto.randomUUID()
      port.onMessage.fire({
        protocol: protocol.BROWSER_AUTOMATION_PROTOCOL,
        kind: 'request',
        request: id,
        client,
        provider,
        instance,
        operation,
        parameters,
      })
      await new Promise((resolve) => setImmediate(resolve))
      const response = replies.find((message) => message.request === id)
      assert.ok(response, `Missing response for ${operation}`)
      return response
    }
    await run({
      request,
      calls,
      tabs,
      attached,
      replies,
      failure,
      browser,
      onAttach(handler) {
        afterAttach = handler
      },
      revokeOnAttach() {
        afterAttach = () => revokeAutomation(origin, provider)
      },
      disconnectOnAttach() {
        afterAttach = () => port.onDisconnect.fire()
      },
    })
  } finally {
    globalThis.chrome = original
  }
}

void test('disconnect during handoff releases a created tab once even when native detach rejects', () =>
  withSessionFixture(
    async ({ request, calls, tabs, attached, replies, failure, browser, disconnectOnAttach }) => {
      failure.detach = true
      disconnectOnAttach()
      const session = crypto.randomUUID()
      const open = await request('open', { session, target: { kind: 'new' } })
      assert.equal(open.ok, false)
      assert.match(open.error, /调用页面已断开/)
      assert.deepEqual(calls, [
        ['attach', 42],
        ['detach', 42],
        ['remove', 42],
      ])
      assert.deepEqual([...tabs.keys()], [41])
      assert.equal(attached.size, 0)
      assert.equal(browser.debugger.onEvent.count(), 0)
      assert.equal(replies.filter((reply) => reply.event === 'closed').length, 1)
    }
  ))

void test('borrowed tabs stay reserved after a failed detach and explicit close is idempotent', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, replies, failure, browser }) => {
    const session = crypto.randomUUID()
    const [tab] = (await request('tabs')).value
    assert.equal((await request('open', { session, target: { kind: 'existing', tab } })).ok, true)
    failure.detach = true
    const closing = await request('close', { session })
    assert.equal(closing.ok, false)
    assert.match(closing.error, /native detach failed/)
    assert.deepEqual([...attached], [41])
    assert.equal(browser.debugger.onEvent.count(), 0)
    assert.match((await request('cdp', { session, message: '{}' })).error, /正在释放/)
    const [newRef] = (await request('tabs')).value
    const competing = await request('open', {
      session: crypto.randomUUID(),
      target: { kind: 'existing', tab: newRef },
    })
    assert.match(competing.error, /另一个自动化会话/)
    failure.detach = false
    assert.equal((await request('close', { session })).ok, true)
    assert.equal((await request('close', { session })).ok, true)
    assert.deepEqual(calls, [
      ['attach', 41],
      ['detach', 41],
      ['detach', 41],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(attached.size, 0)
    assert.equal(replies.filter((reply) => reply.event === 'closed').length, 1)
  }))

void test('attachment failure rolls back the created tab before session registration', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, failure }) => {
    failure.attach = true
    const session = crypto.randomUUID()
    const open = await request('open', { session, target: { kind: 'new' } })
    assert.match(open.error, /native attach failed/)
    assert.deepEqual(calls, [
      ['attach', 42],
      ['remove', 42],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(attached.size, 0)
    assert.equal((await request('close', { session })).ok, true)
    assert.equal(calls.length, 2)
  }))

void test('a failed removal of a created tab can be retried without another native detach', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, replies, failure }) => {
    const session = crypto.randomUUID()
    assert.equal((await request('open', { session, target: { kind: 'new' } })).ok, true)
    failure.remove = true
    assert.match((await request('close', { session })).error, /native remove failed/)
    assert.ok(tabs.has(42))
    assert.equal(attached.size, 0)
    assert.equal(replies.filter((reply) => reply.event === 'closed').length, 0)
    failure.remove = false
    assert.equal((await request('close', { session })).ok, true)
    assert.deepEqual(calls, [
      ['attach', 42],
      ['detach', 42],
      ['remove', 42],
      ['remove', 42],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(replies.filter((reply) => reply.event === 'closed').length, 1)
  }))

void test('revoking one provider during attach releases its session without requiring port disconnect', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, browser, revokeOnAttach }) => {
    revokeOnAttach()
    const session = crypto.randomUUID()
    const open = await request('open', { session, target: { kind: 'new' } })
    assert.match(open.error, /授权已撤回/)
    assert.deepEqual(calls, [
      ['attach', 42],
      ['detach', 42],
      ['remove', 42],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(attached.size, 0)
    assert.equal(browser.debugger.onEvent.count(), 0)
  }))

void test('native detach during attach releases the borrowed tab reservation', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, browser, failure, onAttach }) => {
    onAttach((tabId) => {
      attached.delete(tabId)
      browser.debugger.onDetach.fire({ tabId })
      failure.detach = true
    })
    const [tab] = (await request('tabs')).value
    const open = await request('open', {
      session: crypto.randomUUID(),
      target: { kind: 'existing', tab },
    })
    assert.match(open.error, /浏览器调试连接已断开/)
    assert.deepEqual(calls, [
      ['attach', 41],
      ['detach', 41],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(browser.debugger.onEvent.count(), 0)

    onAttach(undefined)
    failure.detach = false
    const [currentTab] = (await request('tabs')).value
    const newSession = crypto.randomUUID()
    const reopened = await request('open', {
      session: newSession,
      target: { kind: 'existing', tab: currentTab },
    })
    assert.equal(reopened.ok, true)
    assert.equal((await request('close', { session: newSession })).ok, true)
    assert.equal(attached.size, 0)
  }))

void test('a failed authorization recheck cleans the registered resources before returning the error', () =>
  withSessionFixture(async ({ request, calls, tabs, attached, failure, onAttach }) => {
    onAttach(() => {
      failure.check = true
    })
    const open = await request('open', {
      session: crypto.randomUUID(),
      target: { kind: 'new' },
    })
    assert.match(open.error, /authorization check failed/)
    assert.deepEqual(calls, [
      ['attach', 42],
      ['detach', 42],
      ['remove', 42],
    ])
    assert.deepEqual([...tabs.keys()], [41])
    assert.equal(attached.size, 0)
  }))
