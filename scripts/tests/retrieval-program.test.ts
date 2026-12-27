import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createGraphRecallScript,
  createPagedGraphRecallScript,
} from '../../apps/web/src/components/recall/graph-recall-script.ts'
import {
  RetrievalItemSchema,
  RetrievalProgramErrorSchema,
  RetrievalProgramRequestSchema,
  RetrievalProgramResultSchema,
} from '../../packages/core/dist/index.js'
import fixtures from '../../tests/fixtures/retrieval-program.json' with { type: 'json' }

void test('graph recall quotes both Python arguments without changing the query', () => {
  const { query, script } = fixtures.graphRecall
  assert.equal(createGraphRecallScript(query), script)
  assert.equal(
    createGraphRecallScript('\0\r'),
    String.raw`(lexical("\u0000\r", limit=20) | semantic("\u0000\r", limit=20)).top(5).propagate(depth=2)`
  )
})

void test('script requests preserve source text and the session token', () => {
  const requests = [
    { script: fixtures.graphRecall.script },
    { script: 'x = 1\nx\n', session: fixtures.ranked.session },
  ]
  for (const request of requests) {
    assert.deepEqual(RetrievalProgramRequestSchema.parse(request), request)
  }
  assert.equal(RetrievalProgramRequestSchema.safeParse({ script: 123 }).success, false)
  assert.equal(
    RetrievalProgramRequestSchema.safeParse({ script: '1', session: 'invalid' }).success,
    false
  )
})

void test('script request length follows the OpenAPI Unicode character bounds', () => {
  const script = '猫'.repeat(32767) + '🐈'
  assert.equal(RetrievalProgramRequestSchema.parse({ script }).script, script)
  for (const invalid of ['', script + '🐈']) {
    assert.equal(RetrievalProgramRequestSchema.safeParse({ script: invalid }).success, false)
  }
})

void test('script result parses ranked hits, JSON values and structured diagnostics', () => {
  for (const result of [fixtures.ranked, fixtures.valueResult]) {
    assert.deepEqual(RetrievalProgramResultSchema.parse(result), result)
  }
  const result = { ...fixtures.valueResult, diagnostics: fixtures.errors }
  assert.deepEqual(RetrievalProgramResultSchema.parse(result), result)
  assert.equal(
    RetrievalProgramResultSchema.safeParse({ ...result, diagnostics: {} }).success,
    false
  )
  assert.deepEqual(RetrievalProgramResultSchema.parse({ session: result.session }), {
    session: result.session,
    items: null,
    value: null,
    diagnostics: [],
  })
  assert.equal(
    RetrievalProgramResultSchema.safeParse({
      ...result,
      value: { ['__proto__']: undefined },
    }).success,
    false
  )
})

void test('script diagnostics preserve all five error kinds and preflight positions', () => {
  for (const error of fixtures.errors) {
    assert.deepEqual(RetrievalProgramErrorSchema.parse(error), error)
  }
  assert.equal(
    RetrievalProgramErrorSchema.safeParse({ kind: 'unknown', message: 'Oops' }).success,
    false
  )
})

void test('items retain all feature and graph reasons in order', () => {
  const [direct, related] = fixtures.ranked.items
  assert.ok(direct && related)
  const reasons = [
    ...Array.from({ length: 12 }, () => direct.reasons).flat(),
    ...Array.from({ length: 8 }, () => related.reasons).flat(),
  ]
  const feature = reasons.filter(({ kind }) => kind === 'feature')
  const graph = reasons.filter(({ kind }) => kind === 'propagation')
  const item = {
    ...direct,
    reasons: [...feature, { kind: 'script', summary: 'Decision chain' }, ...graph],
  }
  assert.deepEqual(RetrievalItemSchema.parse(item), item)
  assert.equal(
    RetrievalItemSchema.safeParse({ ...item, reasons: [...feature, ...graph, ...graph] }).success,
    true
  )
  assert.equal(RetrievalItemSchema.safeParse({ ...item, entity: 'block:01' }).success, false)
  assert.equal(
    RetrievalItemSchema.safeParse({ ...item, reasons: [...graph, ...feature] }).success,
    false
  )
})

void test('paged graph requests quote input and look ahead at both traversal levels', () => {
  const query = 'quoted "seed"\n\0'
  const script = createPagedGraphRecallScript(query, { kind: 'graph', seed: 10, neighbor: 40 })
  assert.ok(script.includes(`hybrid(${JSON.stringify(query)}, limit=6, offset=10)`))
  assert.ok(script.includes('propagate(depth=2, limit=21, offset=40)'))
  assert.ok(script.includes('neighbors[:20]'))
  assert.throws(
    () => createPagedGraphRecallScript(query, { kind: 'graph', seed: 0, neighbor: -1 }),
    RangeError
  )
  const result = RetrievalProgramResultSchema.parse({
    session: fixtures.ranked.session,
    diagnostics: [
      {
        kind: 'runtime',
        message: 'Partial results',
        feature_error: { feature: 'semantic', code: 'unavailable', message: 'Unavailable' },
      },
    ],
  })
  assert.equal(result.diagnostics[0]?.feature_error?.feature, 'semantic')
})
