import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'

const root = fileURLToPath(new URL('../..', import.meta.url))

void test('packed SDK works without UI, source aliases, startup or selected App connection', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'inkcre-sdk-'))
  try {
    const packageRoot = path.join(root, 'packages/core')
    const metadata = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'))
    const packed = JSON.parse(
      execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', directory], {
        cwd: packageRoot,
        encoding: 'utf8',
      })
    )
    const destination = path.join(directory, 'node_modules/@inkcre/core')
    await mkdir(destination, { recursive: true })
    execFileSync('tar', [
      '-xzf',
      path.join(directory, packed[0].filename),
      '--strip-components=1',
      '-C',
      destination,
    ])
    for (const dependency of Object.keys(metadata.dependencies)) {
      const link = path.join(directory, 'node_modules', dependency)
      await mkdir(path.dirname(link), { recursive: true })
      await symlink(path.join(packageRoot, 'node_modules', dependency), link)
    }
    await writeFile(
      path.join(directory, 'consumer.mjs'),
      `
      import assert from 'node:assert/strict'
      globalThis.fetch = () => { throw new Error('Unexpected network/startup') }
      const { DatabaseClient, PostgreSQLBlobStorage, rawPostgrestFetch, PeerOutcomeUnknown } = await import('@inkcre/core/sdk')
      assert.equal(typeof PeerOutcomeUnknown, 'function')
      const calls = []
      let finishA
      const transport = async (input, init) => {
        calls.push({ url: String(input), token: new Headers(init.headers).get('Authorization'), body: init.body })
        if (String(input).includes('read_storage_blob')) return new Response(new Uint8Array([1, 2, 3]))
        if (String(input).startsWith('https://a.example') && !finishA) await new Promise(resolve => { finishA = resolve })
        return Response.json([{ id: 1, content: 'retained', resolver: 'core.text.v1', storage: null }])
      }
      const selected = { baseUrl: 'https://a.example', tokenProvider: async () => 'token-a', fetch: transport }
      const a = new DatabaseClient('blocks', undefined, selected)
      const pendingA = a.from().select().then(value => value)
      while (!finishA) await new Promise(resolve => setTimeout(resolve, 0))
      selected.baseUrl = 'https://b.example'
      selected.tokenProvider = async () => 'token-b'
      const b = new DatabaseClient('blocks', undefined, selected)
      const resultB = await b.insert({ content: 'B', resolver: 'core.text.v1' }).select()
      finishA()
      const resultA = await pendingA
      assert.equal(resultA.data[0].id, 1)
      assert.equal(resultB.data[0].id, 1)
      assert.equal(calls[0].url.startsWith('https://a.example/'), true)
      assert.equal(calls[0].token, 'Bearer token-a')
      assert.equal(calls[1].url.startsWith('https://b.example/'), true)
      assert.equal(calls[1].token, 'Bearer token-b')
      assert.equal(JSON.parse(calls[1].body).content, 'B')
      const storage = PostgreSQLBlobStorage.forConnection(selected)
      selected.baseUrl = 'https://c.example'
      const bytes = await storage.getRawContent(JSON.stringify({ blob_id: '00000000-0000-4000-8000-000000000001' }))
      assert.deepEqual([...bytes], [1, 2, 3])
      assert.equal(calls[2].url.startsWith('https://b.example/'), true)
      console.log('Packed independent SDK: import, isolated targets, typed writes and binary storage passed')
    `
    )
    execFileSync(process.execPath, ['consumer.mjs'], { cwd: directory, stdio: 'inherit' })
    await writeFile(
      path.join(directory, 'consumer.mts'),
      `
      import { DatabaseClient, encodeBlockFileContent, getBlockStoragePointer, type BlockFileMetadata, type DatabaseConnection, type RelationRow } from '@inkcre/core/sdk'
      const connection: DatabaseConnection = { baseUrl: 'https://example.test', tokenProvider: async () => 'unused' }
      const client = new DatabaseClient('blocks', undefined, connection)
      const response = await client.from().select()
      const blocks: RelationRow<'blocks'>[] | null = response.data
      const fileMetadata: BlockFileMetadata = { filename: 'attachment' }
      const block = blocks?.[0]
      if (block?.storage != null)
        await client.from().insert({
          resolver: 'core.file.v1',
          storage: block.storage,
          content: encodeBlockFileContent(getBlockStoragePointer(block), fileMetadata),
        })
    `
    )
    execFileSync(
      process.execPath,
      [
        path.join(root, 'node_modules/typescript/bin/tsc'),
        '--noEmit',
        '--strict',
        '--target',
        'esnext',
        '--module',
        'nodenext',
        'consumer.mts',
      ],
      {
        cwd: directory,
        stdio: 'inherit',
      }
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

void test('extension installations project Peer selections and compare exact pins when writing', async (t) => {
  const { configStore, ExtensionModel, ExtensionParticipationModel, shutdownTelemetry } =
    await import('../../packages/core/dist/index.js')
  const name = 'example/mail'
  const peerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const otherPeerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const previousMeta = { ...configStore.metaConfig }
  const original = {
    ...previousMeta,
    INKCRE_PGREST_URL: 'http://localhost:39990/inkcre/',
    INKCRE_JWT_SECRET: 'test-extension-installation-connection',
  }
  Object.assign(configStore.metaConfig, original)
  t.after(async () => {
    await shutdownTelemetry()
    Object.assign(configStore.metaConfig, previousMeta)
  })

  const selection = { distribution: null, version: '1.0.0', source_repository: null }
  const legacy = { ...selection, config_schema: null, enabled: true }
  const other = {
    ...legacy,
    distribution: 'python',
    version: '2.0.0',
    config_schema: { type: 'object' },
  }
  const row = { name, installations: { [peerId]: legacy, [otherPeerId]: other } }
  const requests = []
  let rpcResult = null
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/configs') || url.pathname.endsWith('/logs')) {
      return Response.json([])
    }
    assert.ok(new Headers(init.headers).get('Authorization')?.startsWith('Bearer '))
    requests.push({ url, body: init.body ? JSON.parse(init.body) : undefined })
    if (init.method === 'POST') {
      assert.equal(url.pathname, '/inkcre/rpc/patch_extension_installation')
      return Response.json(rpcResult)
    }
    assert.equal(url.pathname, '/inkcre/extensions')
    if (url.searchParams.get('select') === 'name,nickname,config,installations') {
      return Response.json([
        { ...row, nickname: 'Mail', config: { folder: 'INBOX' } },
        { name: 'example/notes', nickname: null, config: {}, installations: {} },
      ])
    }
    assert.equal(url.searchParams.get('select'), 'name,installations')
    return Response.json([row])
  })

  const [mail, notes] = await ExtensionModel.listWithInstallations()
  assert.equal(requests.length, 1)
  assert.ok(mail.extension instanceof ExtensionModel)
  assert.deepEqual(mail.extension.config, { folder: 'INBOX' })
  assert.deepEqual(mail.installations, row.installations)
  assert.deepEqual(notes.installations, {})
  const both = await ExtensionParticipationModel.list()
  assert.deepEqual(
    both.map(({ peer_id, version }) => [peer_id, version]),
    [
      [peerId, '1.0.0'],
      [otherPeerId, '2.0.0'],
    ]
  )
  const [pin] = await ExtensionParticipationModel.list(peerId.toUpperCase())
  assert.equal(pin.peer_id, peerId)
  assert.equal(requests.at(-1).url.searchParams.get('installations'), `cs.{"${peerId}":{}}`)

  const next = {
    distribution: 'module_federation',
    version: '1.1.0',
    source_repository: 'https://github.com/Example/Mail',
    config_schema: null,
  }
  rpcResult = { ...next, enabled: true }
  const installed = await ExtensionParticipationModel.select({
    peerId,
    name,
    distribution: next.distribution,
    version: next.version,
    sourceRepository: 'https://github.com/Example/Mail.git/',
    expectedVersion: '1.0.0',
    expectedSourceRepository: null,
  })
  assert.equal(installed.enabled, true)
  assert.deepEqual(requests.at(-1).body, {
    p_name: name,
    p_peer_id: peerId,
    p_patch: next,
    p_expected: selection,
  })

  rpcResult = null
  await assert.rejects(() => pin.setEnabled(false), /selection changed/)
  assert.deepEqual(requests.at(-1).body.p_patch, { enabled: false })
  assert.deepEqual(requests.at(-1).body.p_expected, selection)
  await assert.rejects(() => installed.remove(), /Disable this Peer/)
  assert.equal(requests.at(-1).body.p_patch, null)
  assert.deepEqual(requests.at(-1).body.p_expected, {
    distribution: next.distribution,
    version: next.version,
    source_repository: next.source_repository,
    enabled: false,
  })

  configStore.metaConfig.INKCRE_PGREST_URL = 'https://changed.example'
  assert.deepEqual(await ExtensionParticipationModel.readForConnection(original, peerId, name), {
    name,
    peer_id: peerId,
    ...legacy,
  })
  assert.equal(requests.at(-1).url.origin, 'http://localhost:39990')
})

void test('Python setup follows the selected Web release and the same rule for any publisher', async (t) => {
  const { ExtensionParticipationModel, getGitHubPythonSetupRelease } =
    await import('../../packages/core/dist/index.js')
  const name = 'example/mail'
  const version = '0.5.0'
  const peer = 'web-peer'
  const webRepository = 'https://github.com/example/mail-web'
  const pythonRepository = 'https://github.com/another-owner/mail-python'
  const webTag = `inkcre-ext/${name}/module_federation/v${version}`
  const webEndpoint = `https://api.github.com/repos/example/mail-web/releases/tags/${encodeURIComponent(webTag)}`
  const pythonEndpoint =
    'https://api.github.com/repos/another-owner/mail-python/releases?per_page=100'
  const sameRepoEndpoint = 'https://api.github.com/repos/example/mail-web/releases?per_page=100'
  const makeRelease = (tag_name, host_sdk, metadata = {}) => ({
    draft: false,
    tag_name,
    body: `<!-- inkcre-release\n${JSON.stringify({
      schema_version: 1,
      source_path: '.',
      host_sdk,
      host_sdk_version: '^0.4.0',
      ...metadata,
    })}\n-->`,
  })
  const pythonRelease = makeRelease(`inkcre-ext/${name}/python/v0.4.0`, 'core-py')
  const unrelatedRelease = makeRelease('inkcre-ext/example/other/python/v0.9.0', 'core-py')
  const calls = []
  let sourceRepository = webRepository
  let declaredRepository = pythonRepository
  let hasCounterpart = true
  t.mock.method(ExtensionParticipationModel, 'get', async (peerId, extensionName) => {
    assert.equal(peerId, peer)
    assert.equal(extensionName, name)
    return { version, source_repository: sourceRepository }
  })
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url)
    if (url === webEndpoint) {
      return Response.json(
        makeRelease(webTag, '@inkcre/core', {
          manifest_url: 'https://assets.example/mail/mf-manifest.json',
          python_repository: declaredRepository,
        })
      )
    }
    assert.ok([pythonEndpoint, sameRepoEndpoint].includes(url), url)
    return Response.json(hasCounterpart ? [unrelatedRelease, pythonRelease] : [unrelatedRelease])
  })

  const external = await getGitHubPythonSetupRelease(name, peer)
  assert.equal(external.repository, pythonRepository)
  assert.equal(external.name, name)
  assert.equal(external.version, '0.4.0')
  assert.deepEqual(calls.splice(0), [webEndpoint, pythonEndpoint])

  declaredRepository = undefined
  assert.equal((await getGitHubPythonSetupRelease(name, peer)).repository, webRepository)
  assert.deepEqual(calls.splice(0), [webEndpoint, sameRepoEndpoint])

  hasCounterpart = false
  await assert.rejects(() => getGitHubPythonSetupRelease(name, peer), /No published Python release/)
  assert.deepEqual(calls.splice(0), [webEndpoint, sameRepoEndpoint])

  sourceRepository = null
  assert.equal(await getGitHubPythonSetupRelease(name, peer), null)
  assert.deepEqual(calls, [])
})

void test('GitHub discovery and exact lookup resolve both Web release entry formats', async (t) => {
  const {
    getGitHubExtensionDocumentation,
    getGitHubExtensionRelease,
    listGitHubExtensionReleases,
    supportsGitHubExtensionSdk,
  } = await import('../../packages/core/dist/index.js')
  const repository = 'https://github.com/InKCre/example'
  const api = 'https://api.github.com/repos/InKCre/example/releases'
  const tag = 'inkcre-ext/example/mail/module_federation/v0.5.0'
  const pythonTag = 'inkcre-ext/example/mail/python/v0.4.0'
  const manifestTag = 'inkcre-ext/example/mail/module_federation/v0.4.0'
  const asset_name = 'remoteEntry.js'
  const global_name = 'inkcre_example_mail_0_5_0'
  const assetUrl = `https://github.com/inkcre/Renamed/releases/download/${encodeURIComponent(tag)}/${asset_name}`
  const manifest_url = 'https://assets.example/mail/0.4.0/mf-manifest.json'
  const docsRef = `refs/tags/${tag}`
  const docsPath = 'plugins/mail/docs/user'
  const docsEndpoint = `https://api.github.com/repos/InKCre/example/contents/${docsPath}?ref=${encodeURIComponent(docsRef)}`
  const descriptor = {
    schema_version: 1,
    source_path: 'plugins/mail',
    host_sdk: '@inkcre/core',
    host_sdk_version: '>=0.4.0 <0.5.0',
  }
  const script = { asset_name, global_name }
  const makeRelease = (tag_name, metadata, assets = []) => ({
    draft: false,
    tag_name,
    body: `<!-- inkcre-release\n${JSON.stringify({ ...descriptor, ...metadata })}\n-->`,
    assets,
  })
  const assets = [{ name: asset_name, browser_download_url: assetUrl }]
  const manifest = makeRelease(manifestTag, { manifest_url })
  const python = makeRelease(pythonTag, { host_sdk: 'core-py' })
  let exact = makeRelease(tag, { script }, assets)
  let docsExist = true
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === `${api}?per_page=100`) return Response.json([manifest, python, exact])
    if (url === docsEndpoint) return new Response(null, { status: docsExist ? 200 : 404 })
    assert.equal(url, `${api}/tags/${encodeURIComponent(tag)}`)
    return Response.json(exact)
  })

  const [scriptRelease, manifestRelease, pythonRelease] =
    await listGitHubExtensionReleases(repository)
  assert.deepEqual(scriptRelease.webEntry, { script: { url: assetUrl, global_name } })
  assert.deepEqual(manifestRelease.webEntry, { manifest_url })
  assert.equal(pythonRelease.distribution, 'python')
  assert.equal(pythonRelease.webEntry, undefined)
  assert.deepEqual(
    await getGitHubExtensionRelease(repository, 'example/mail', 'module_federation', '0.5.0'),
    scriptRelease
  )
  assert.equal(supportsGitHubExtensionSdk(scriptRelease, '@inkcre/core', '0.4.5'), true)
  assert.equal(supportsGitHubExtensionSdk(scriptRelease, '@inkcre/core', '0.5.0'), false)
  assert.equal(
    await getGitHubExtensionDocumentation(scriptRelease),
    `${repository}/tree/${docsRef}/${docsPath}`
  )
  docsExist = false
  assert.equal(await getGitHubExtensionDocumentation(scriptRelease), null)

  for (const [label, release] of [
    ['both entry formats', makeRelease(tag, { script, manifest_url }, assets)],
    ['no entry format', makeRelease(tag, {})],
    [
      'invalid global',
      makeRelease(tag, { script: { ...script, global_name: 'inkcre.mail' } }, assets),
    ],
    [
      'no matching attachment',
      makeRelease(tag, { script }, [{ ...assets[0], name: 'different.js' }]),
    ],
    [
      'attachment without .js suffix',
      makeRelease(tag, { script: { ...script, asset_name: 'remoteEntry.zip' } }, [
        { name: 'remoteEntry.zip', browser_download_url: assetUrl.replace(/\.js$/, '.zip') },
      ]),
    ],
    [
      'attachment without HTTPS',
      makeRelease(tag, { script }, [
        { name: asset_name, browser_download_url: assetUrl.replace('https:', 'http:') },
      ]),
    ],
  ]) {
    exact = release
    await assert.rejects(
      () => getGitHubExtensionRelease(repository, 'example/mail', 'module_federation', '0.5.0'),
      /no matching InKCre release description/,
      label
    )
    assert.equal((await listGitHubExtensionReleases(repository)).length, 2, label)
  }
})

async function authenticationFixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'inkcre-auth-'))
  try {
    const { default: ts } = await import('typescript')
    for (const dependency of ['vue', 'jose', '@supabase/postgrest-js']) {
      const link = path.join(directory, 'node_modules', dependency)
      await mkdir(path.dirname(link), { recursive: true })
      await symlink(path.join(root, 'packages/core/node_modules', dependency), link)
    }
    for (const file of ['auth/store', 'auth/sign', 'auth/defaults', 'base/client', 'base/db-api']) {
      const source = await readFile(path.join(root, 'packages/core/src', `${file}.ts`), 'utf8')
      let output = ts
        .transpileModule(source, {
          compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
        })
        .outputText.replace(/(['"])(\.{1,2}\/[^'"]+)\1/g, (_, quote, specifier) => {
          const target = specifier === '../auth' ? '../auth/store' : specifier
          return `${quote}${target}.js${quote}`
        })
      if (file === 'auth/sign') {
        output = output.replace(
          'export async function signDatabaseToken',
          'async function signImmediately'
        )
        output += `
          let nextGate
          export function deferNextSignature() {
            let release
            nextGate = new Promise(resolve => { release = resolve })
            return release
          }
          export async function signDatabaseToken(secret) {
            const gate = nextGate
            nextGate = undefined
            const signed = await signImmediately(secret)
            if (gate) await gate
            return signed
          }
        `
      }
      await mkdir(path.dirname(path.join(directory, file)), { recursive: true })
      await writeFile(path.join(directory, `${file}.js`), output)
    }
    await writeFile(path.join(directory, 'package.json'), '{"type":"module"}')
    await writeFile(
      path.join(directory, 'config.js'),
      `
      import { reactive } from 'vue'
      export const configStore = reactive({ metaConfig: { INKCRE_PGREST_URL: '', INKCRE_JWT_SECRET: '' } })
    `
    )
    const contract = JSON.parse(
      await readFile(
        path.join(root, 'packages/core/src/database/runtime-contract.generated.json'),
        'utf8'
      )
    )
    await writeFile(
      path.join(directory, 'database.js'),
      `export const peerJwtContract = ${JSON.stringify(contract.jwt)}`
    )
    await mkdir(path.join(directory, 'obsrv'))
    await writeFile(
      path.join(directory, 'obsrv/telemetry.js'),
      `
      export const SpanKind = { CLIENT: 2 }
      export const SpanStatusCode = { ERROR: 2 }
      export const observeOperation = (_name, operation) => operation(undefined, undefined, {})
    `
    )
    const load = (file) => import(pathToFileURL(path.join(directory, `${file}.js`)).href)
    return {
      ...(await load('auth/store')),
      ...(await load('auth/sign')),
      ...(await load('base/db-api')),
      ...(await load('config')),
      dispose: () => rm(directory, { recursive: true, force: true }),
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}

void test('Vue default authentication renews JWTs and binds requests to the selected connection', async () => {
  const { authStore, configStore, DBAPIClient, rawPostgrestFetch, dispose, deferNextSignature } =
    await authenticationFixture()
  const { createHmac } = await import('node:crypto')
  const originalFetch = globalThis.fetch
  const originalNow = Date.now
  const originalConfig = { ...configStore.metaConfig }
  const calls = []
  let now = Date.UTC(2030, 0, 1)
  Date.now = () => now
  const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
  const matchesSecret = (token, secret) => {
    const [header, payload, signature] = token.split('.')
    return (
      createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url') === signature
    )
  }
  const select = (baseUrl, secret) => {
    configStore.metaConfig.INKCRE_PGREST_URL = baseUrl
    configStore.metaConfig.INKCRE_JWT_SECRET = secret
  }
  globalThis.fetch = async (input, init) => {
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      token: new Headers(init.headers).get('Authorization').slice(7),
    })
    return Response.json([])
  }
  try {
    select('https://a.example/database/', 'secret-a')
    const client = new DBAPIClient('blocks')
    await client.from().select().throwOnError()
    const first = calls.at(-1).token
    assert.equal(matchesSecret(first, 'secret-a'), true)
    assert.equal(claims(first).iat, Math.floor(now / 1000) - 5)
    assert.equal(authStore.token.value, first)
    now = claims(first).exp * 1000 - 1
    assert.equal(await authStore.getToken(), first)
    now += 1
    const concurrent = await Promise.all([authStore.getToken(), authStore.getToken()])
    assert.equal(concurrent[0], concurrent[1])
    await client.from().select().throwOnError()
    const renewed = calls.at(-1).token
    assert.ok(claims(renewed).exp > claims(first).exp)
    assert.equal(matchesSecret(renewed, 'secret-a'), true)

    select('https://a.example/database/', 'secret-a-replaced')
    assert.equal(authStore.token.value, undefined)
    await client.from().select().throwOnError()
    assert.equal(matchesSecret(calls.at(-1).token, 'secret-a-replaced'), true)
    const oldBuilder = client.from().select().retry(false).throwOnError()
    select('https://b.example/database', 'secret-b')
    const beforeOld = calls.length
    await assert.rejects(Promise.resolve(oldBuilder), /does not match the selected connection/)
    assert.equal(calls.length, beforeOld)
    await client.from().select().throwOnError()
    assert.equal(calls.at(-1).url.startsWith('https://b.example/database/'), true)
    assert.equal(matchesSecret(calls.at(-1).token, 'secret-b'), true)

    select('https://a.example/database', 'late-secret-a')
    const releaseA = deferNextSignature()
    const lateA = authStore.newToken()
    select('https://b.example/database', 'current-secret-b')
    const signedB = await authStore.newToken()
    releaseA()
    await assert.rejects(lateA, /Failed to sign a new token/)
    assert.equal(authStore.token.value, signedB)
    assert.equal(matchesSecret(signedB, 'current-secret-b'), true)

    select('https://a.example/database', 'request-secret-a')
    const signingRequest = rawPostgrestFetch('/rpc/read')
    select('https://b.example/database', 'request-secret-b')
    const beforeSigning = calls.length
    await assert.rejects(signingRequest, /Failed to sign a new token|connection changed/)
    assert.equal(calls.length, beforeSigning)
    await rawPostgrestFetch('/rpc/read')
    assert.equal(matchesSecret(calls.at(-1).token, 'request-secret-b'), true)

    for (const baseUrl of [
      'https://b.example/databases',
      'https://b.example:444/database',
      'https://other.example/database',
    ]) {
      await assert.rejects(rawPostgrestFetch('/rpc/read', { baseUrl }), /does not match/)
    }
    await assert.rejects(rawPostgrestFetch('https://other.example/rpc/read'), /does not match/)
    select('https://B.EXAMPLE:443/database/', 'normalized-secret')
    await rawPostgrestFetch('/rpc/read', { baseUrl: 'https://b.example/database' })
    assert.equal(matchesSecret(calls.at(-1).token, 'normalized-secret'), true)

    const providerCalls = []
    const provider = async function (...args) {
      providerCalls.push({ args, receiver: this })
      return 'explicit-token'
    }
    const explicit = new DBAPIClient(
      'blocks',
      undefined,
      'inkcre',
      'https://explicit.example',
      provider
    )
    await explicit.from().select().throwOnError()
    await rawPostgrestFetch('/rpc/read', {
      baseUrl: 'https://explicit.example',
      tokenProvider: provider,
    })
    assert.equal(calls.at(-1).token, 'explicit-token')
    assert.deepEqual(providerCalls, [
      { args: [], receiver: undefined },
      { args: [], receiver: undefined },
    ])

    let markStarted
    const started = new Promise((resolve) => {
      markStarted = resolve
    })
    let finish
    const finishRequest = new Promise((resolve) => {
      finish = resolve
    })
    const inFlight = rawPostgrestFetch('/rpc/read', {
      fetch: async (input, init) => {
        const sentToken = new Headers(init.headers).get('Authorization').slice(7)
        assert.equal(matchesSecret(sentToken, 'normalized-secret'), true)
        assert.equal(new URL(input).origin, 'https://b.example')
        markStarted()
        await finishRequest
        return Response.json([])
      },
    })
    await Promise.race([
      started,
      inFlight.then(() => {
        throw new Error('Request completed before reaching the transport.')
      }),
    ])
    select('https://c.example/database', 'secret-c')
    finish()
    await inFlight
    now += 1000
    const refreshed = await authStore.refreshToken()
    assert.equal(authStore.token.value, refreshed)
    assert.equal(matchesSecret(refreshed, 'secret-c'), true)
    select('', 'secret-only')
    assert.equal(matchesSecret(await authStore.newToken(), 'secret-only'), true)
    select('', '')
    await assert.rejects(rawPostgrestFetch('/rpc/read'), /not configured/)
    await assert.rejects(authStore.getToken(), /Failed to sign a new token/)
    assert.equal(authStore.token.value, undefined)
  } finally {
    Date.now = originalNow
    globalThis.fetch = originalFetch
    Object.assign(configStore.metaConfig, originalConfig)
    await dispose()
  }
})
