import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

const accountId = 1000
const edge = (to_: number, content = 'stars') => ({ from_: accountId, to_, content })

async function setup(t: TestContext) {
  const corePath = fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url))
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    plugins: [vue()],
    resolve: { alias: { '@inkcre/core': corePath } },
    server: { middlewareMode: true, watch: null, ws: false },
    css: {
      preprocessorOptions: {
        scss: { additionalData: '@use "@inkcre/ui-web/styles/mixins" as *;' },
      },
    },
  })
  t.after(() => vite.close())
  const { Block, Relation } = (await vite.ssrLoadModule(corePath)) as typeof import('@inkcre/core')
  const { AccountResolver, ListResolver, RepositoryResolver } = (await vite.ssrLoadModule(
    '/src/resolver.ts'
  )) as typeof import('../src/resolver.ts')

  function account(edges: ReturnType<typeof edge>[]) {
    const resolver = new AccountResolver(
      Block.parse({
        id: accountId,
        storage: null,
        resolver: AccountResolver.type,
        content: JSON.stringify({
          node_id: 'account',
          kind: 'user',
          login: 'fixture',
          url: 'https://example.invalid/fixture',
        }),
      })
    )
    t.mock.method(resolver, 'getRelations', async () =>
      edges.map((relation, id) => Relation.parse({ ...relation, id }))
    )
    return resolver
  }

  return { Block, account, ListResolver, RepositoryResolver }
}

void test('an account reads 505 related blocks in parallel and keeps relationship order', async (t) => {
  const { Block, account, ListResolver, RepositoryResolver } = await setup(t)
  const stars = Array.from({ length: 501 }, (_, index) => index + 1)
  const owned = [2, 502, 503, 504, 505]
  const resolver = account([
    ...stars.map((id) => edge(id)),
    edge(2),
    ...owned.map((id) => edge(id, 'owns')),
    { from_: 999, to_: accountId, content: 'stars' },
  ])
  const relations = t.mock.method(resolver, 'getRelations')
  const reads: { ids: number[]; release: () => void }[] = []
  let draining = false
  t.mock.method(Block, 'getMany', async (ids: Iterable<number>) => {
    const refs = [...ids]
    if (!draining) {
      await new Promise<void>((release) => {
        reads.push({ ids: refs, release })
      })
    }
    return refs.toReversed().flatMap((id) => {
      if (id === 505) return []
      if (id === 504) {
        return [Block.parse({ id, storage: null, resolver: 'core.text.v1', content: 'text' })]
      }
      const record =
        id === 503
          ? { node_id: 'list', name: 'Fixture List', slug: 'fixture-list', is_private: false }
          : {
              node_id: String(id),
              name_with_owner: `fixture/repo-${id}`,
              url: `https://example.invalid/fixture/repo-${id}`,
              is_private: false,
              is_archived: false,
            }
      return [
        Block.parse({
          id,
          storage: null,
          resolver: id === 503 ? ListResolver.type : RepositoryResolver.type,
          content: JSON.stringify(record),
        }),
      ]
    })
  })

  assert.equal((await resolver.getPreviewContent()).record.login, 'fixture')
  assert.equal(resolver.solvedContentState.value.status, 'idle')
  assert.equal(relations.mock.callCount(), 0)
  assert.deepEqual(reads, [])
  const pending = resolver.getSolvedContent()
  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
  draining = true
  for (const read of reads.toReversed()) read.release()
  const { groups } = await pending

  assert.deepEqual(
    reads.map((read) => read.ids.length),
    [200, 200, 105]
  )
  assert.deepEqual(
    reads.flatMap((read) => read.ids),
    [...stars, ...owned.slice(1)]
  )
  assert.deepEqual(
    groups.map(({ title, blocks }) => [title, blocks.map((block) => block.blockId)]),
    [
      ['Starred repositories', stars],
      ['Owned repositories', [2, 502]],
      ['Lists', [503]],
    ]
  )
})

void test('a failed window keeps the first error and a retry reads the remaining batch', async (t) => {
  const { Block, account } = await setup(t)
  const failure = new Error('first block batch failed')
  const laterFailure = new Error('second block batch failed')
  let fail = true
  const reads = t.mock.method(Block, 'getMany', async (ids: Iterable<number>) => {
    const first = [...ids][0]
    if (fail && first === 1) {
      await Promise.resolve()
      throw failure
    }
    if (fail && first === 201) throw laterFailure
    return []
  })
  const empty = await account([]).getSolvedContent()
  assert.ok(empty.groups.every((group) => group.blocks.length === 0))
  assert.equal(reads.mock.callCount(), 0)

  const resolver = account(Array.from({ length: 601 }, (_, index) => edge(index + 1)))
  await assert.rejects(resolver.getSolvedContent(), (error) => error === failure)
  assert.equal(resolver.solvedContentState.value.status, 'error')
  assert.equal(reads.mock.callCount(), 3)

  fail = false
  reads.mock.resetCalls()
  await resolver.getSolvedContent()
  assert.equal(resolver.solvedContentState.value.status, 'success')
  assert.deepEqual(
    reads.mock.calls.map((call) => [...call.arguments[0]].length),
    [200, 200, 200, 1]
  )
})
