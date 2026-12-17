import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RetrievalProgramResultSchema,
  RetrievalProgramSchema,
  RetrievalReasonSchema,
  RetrievalStepSchema,
} from '../../packages/core/src/retrieval-program/schema.ts'

void test('fusion weights are nonnegative and correspond one to one to its inputs', () => {
  const step = { id: 'f', op: 'fuse', inputs: ['a', 'b'] }
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [0, 1.5] }).success, true)
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [-1, 1] }).success, false)
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [1] }).success, false)
  assert.equal(
    RetrievalStepSchema.safeParse({ ...step, weights: [100, 100], k: 1000 }).success,
    true
  )
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [1e308, 1e308] }).success, false)
  assert.equal(RetrievalStepSchema.safeParse({ ...step, k: 1000.1 }).success, false)
})

void test('lexical evidence identifies its representation and evidence entity', () => {
  const reason = { kind: 'feature', feature: 'lexical', rank: 1 }
  const evidence = { kind: 'text_substring', entity: 'block:23' }
  assert.deepEqual(RetrievalReasonSchema.parse({ ...reason, evidence }), { ...reason, evidence })
  assert.equal(
    RetrievalReasonSchema.safeParse({ ...reason, evidence: evidence.kind }).success,
    false
  )
})

const seed = { id: 's', op: 'seed', entities: ['block:1'] }
const feature = { id: 'f', op: 'feature', query: '  查找线索\n', features: ['lexical', 'semantic'] }
const propagate = { id: 'p', op: 'propagate', from: 's' }
const filter = { id: 't', op: 'filter', from: 's' }
const expand = { id: 'e', op: 'expand', from: 'p' }
const fuse = { id: 'mix', op: 'fuse', inputs: ['f', 'p', 'e'] }

void test('programs preserve each step through a multi-stage retrieval', () => {
  const program = {
    version: 1,
    steps: [seed, feature, propagate, expand, fuse, { ...filter, from: 'mix' }],
    output: 't',
  }
  assert.deepEqual(RetrievalProgramSchema.parse(program), program)
})

const invalidPrograms: [string, unknown[], string][] = [
  ['forward reference', [propagate, seed], 'p'],
  ['duplicate step ID', [seed, seed], 's'],
  ['unknown operation', [{ ...seed, op: 'rerank' }], 's'],
  ['unknown output', [seed], 'missing'],
  ['no steps', [], 's'],
  ['too many steps', Array.from({ length: 17 }, (_, id) => ({ ...seed, id: `s${id}` })), 's0'],
  ['too many seeds', [{ ...seed, entities: Array(101).fill('block:1') }], 's'],
  ['too many fusion inputs', [seed, { ...fuse, inputs: Array(9).fill('s') }], 'mix'],
  ['unknown filter reference', [seed, { ...filter, exclude_from: ['missing'] }], 't'],
  ['invalid graph depth', [seed, { ...propagate, depth: 4 }], 'p'],
  ['invalid edge budget', [seed, propagate, { ...expand, max_edges: 0 }], 'e'],
  ['model without query', [seed, { ...propagate, decision: 'model' }], 'p'],
  ['removed model budget', [seed, { ...propagate, max_model_calls: 1 }], 'p'],
  ['invalid profile', [{ ...feature, profile: 0 }], 'f'],
  ['duplicate features', [{ ...feature, features: ['lexical', 'lexical'] }], 'f'],
  ['blank feature query', [{ ...feature, query: '   ' }], 'f'],
]

for (const [scenario, steps, output] of invalidPrograms) {
  void test(`retrieval program rejects ${scenario}`, () => {
    assert.equal(RetrievalProgramSchema.safeParse({ version: 1, steps, output }).success, false)
  })
}

void test('every relation content key is preserved and its weight is validated', () => {
  const step = { ...propagate, relation_weights: { ['__proto__']: -100, constructor: 100 } }
  assert.deepEqual(RetrievalStepSchema.parse(step), step)
  assert.equal(
    RetrievalStepSchema.safeParse({ ...step, relation_weights: { ['__proto__']: 1e308 } }).success,
    false
  )
})

void test('requests reject unknown fields and null instead of stripping them', () => {
  const program = { version: 1, steps: [feature], output: 'f' }
  assert.equal(RetrievalProgramSchema.safeParse({ ...program, trace: true }).success, false)
  for (const step of [
    { ...feature, filters: null },
    { ...feature, filters: { storage: null } },
    { ...feature, filters: { storage: { eq: null } } },
    { ...feature, filters: { extra: true } },
    { ...feature, filters: { resolver: { eq: 'x', extra: true } } },
    { ...feature, profile: null },
    { ...propagate, query: null },
    { ...propagate, max_edges: null },
    { ...filter, exclude_from: null },
  ]) {
    assert.equal(RetrievalStepSchema.safeParse(step).success, false, JSON.stringify(step))
  }
})

void test('IDs are canonical, step identifiers are nonblank, and storage matches Peer ranges', () => {
  const entities = ['block:1', 'relation:2147483647']
  assert.deepEqual(RetrievalStepSchema.parse({ ...seed, entities }), { ...seed, entities })
  for (const entity of [
    'block:+1',
    'block:01',
    'block:1\n',
    'block:0',
    'block:-1',
    'block:1e2',
    'relation:2147483648',
  ]) {
    assert.equal(
      RetrievalStepSchema.safeParse({ ...seed, entities: [entity] }).success,
      false,
      entity
    )
  }
  for (const step of [
    { ...seed, entities: [] },
    { ...seed, id: ' \t' },
    { ...propagate, from: '\u0085' },
    { ...filter, storage: 0 },
    { ...filter, storage: 2147483648 },
    { ...feature, filters: { storage: { eq: -2147483649 } } },
    { ...feature, filters: { storage: { eq: 2147483648 } } },
  ]) {
    assert.equal(RetrievalStepSchema.safeParse(step).success, false, JSON.stringify(step))
  }
  const match = { ...feature, filters: { storage: { eq: -2147483648 } } }
  assert.deepEqual(RetrievalStepSchema.parse(match), match)
  assert.equal(RetrievalStepSchema.safeParse({ ...filter, storage: 2147483647 }).success, true)
})

void test('a valid feature or propagation query is preserved for Peer normalization', () => {
  const graph = { ...propagate, query: feature.query, similarity: true, max_edges: 10000 }
  const program = { version: 1, steps: [seed, feature, graph], output: 'p' }
  assert.deepEqual(RetrievalProgramSchema.parse(program), program)
  assert.equal(
    RetrievalProgramSchema.safeParse({ ...program, steps: [seed, { ...graph, query: ' \t' }] })
      .success,
    false
  )
})

void test('HTTP diagnostics follow operation-specific fields and omit absent values', () => {
  const errors = [
    { feature: 'semantic', code: 'unavailable', message: 'Feature unavailable' },
    { feature: 'lexical', code: 'failed', message: 'Feature failed' },
  ]
  const featureStep = {
    id: 'f',
    op: 'feature',
    status: 'found',
    count: 1,
    errors: errors.slice(0, 1),
  }
  const graph = {
    id: 'p',
    op: 'propagate',
    status: 'not_found',
    count: 0,
    decision: 'model',
    deterministic: true,
  }
  const item = {
    entity: 'block:1',
    score: 1 / 61,
    reasons: [{ kind: 'feature', feature: 'lexical', rank: 1 }],
  }
  const response = {
    status: 'found',
    deterministic: true,
    items: [item],
    steps: [featureStep, graph],
  }
  assert.deepEqual(RetrievalProgramResultSchema.parse(response), response)
  const failedFeature = { ...featureStep, status: 'failed', count: 0, errors }
  const failed = { ...response, status: 'failed', items: [], steps: [failedFeature] }
  assert.deepEqual(RetrievalProgramResultSchema.parse(failed), failed)
  const fallback = {
    ...response,
    steps: [featureStep, { ...graph, decision: 'rules_fallback' }],
  }
  assert.deepEqual(RetrievalProgramResultSchema.parse(fallback), fallback)
  const mixed = {
    ...response,
    deterministic: false,
    steps: [{ ...graph, decision: 'rules_fallback', deterministic: false }],
  }
  assert.deepEqual(RetrievalProgramResultSchema.parse(mixed), mixed)

  const { deterministic, ...withoutDeterminism } = response
  assert.equal(deterministic, true)
  for (const badResponse of [
    withoutDeterminism,
    { ...response, extra: true },
    { ...response, items: [{ ...item, score: null }] },
    { ...response, items: [{ ...item, label: null }] },
    { ...response, steps: [{ ...featureStep, deterministic: true }] },
    { ...response, steps: [{ ...featureStep, errors: [{ ...errors[0], code: 'internal' }] }] },
    { ...response, steps: [{ ...graph, model_calls: 0 }] },
  ]) {
    assert.equal(RetrievalProgramResultSchema.safeParse(badResponse).success, false)
  }
})

void test('result parsing preserves all seed and feature reasons and limits only graph reasons', () => {
  const seeds = [
    { kind: 'seed', rank: 1 },
    { kind: 'seed', rank: 2 },
  ]
  const features = Array.from({ length: 9 }, (_, index) => ({
    kind: 'feature',
    feature: 'lexical',
    rank: 1,
    evidence: { kind: 'text_substring', entity: `block:${index + 10}` },
  }))
  const propagation = {
    kind: 'propagation',
    seed: 'block:2',
    blocks: ['block:2', 'block:1'],
    relations: ['relation:1'],
    contribution: 0.5,
  }
  const structures = Array.from({ length: 7 }, (_, index) => ({
    kind: 'structure',
    from: 'block:2',
    relation: `relation:${index + 2}`,
    direction: 'out',
  }))
  const response = {
    status: 'found',
    deterministic: true,
    steps: [{ id: 'mix', op: 'fuse', status: 'found', count: 1 }],
    items: [
      {
        entity: 'block:1',
        score: 1,
        reasons: [...seeds, ...features, propagation, ...structures],
      },
    ],
  }
  assert.deepEqual(RetrievalProgramResultSchema.parse(response), response)
  for (const reasons of [
    [
      ...seeds,
      ...features,
      propagation,
      ...structures,
      { ...structures[0], relation: 'relation:9' },
    ],
    [...features, ...seeds, propagation, ...structures],
    [...seeds, ...features, ...structures, propagation],
  ]) {
    const malformed = { ...response, items: [{ ...response.items[0], reasons }] }
    assert.equal(RetrievalProgramResultSchema.safeParse(malformed).success, false)
  }
})

void test('propagation preserves a zero-contribution reason for a positive result', () => {
  const response = {
    status: 'found',
    deterministic: true,
    steps: [
      { id: 's', op: 'seed', status: 'found', count: 1 },
      {
        id: 'p',
        op: 'propagate',
        status: 'found',
        count: 1,
        decision: 'rules',
        deterministic: true,
      },
    ],
    items: [
      {
        entity: 'block:3',
        score: Number.MIN_VALUE,
        reasons: [
          {
            kind: 'propagation',
            seed: 'block:1',
            blocks: ['block:1', 'block:2', 'block:3'],
            relations: ['relation:1', 'relation:3'],
            contribution: 0,
          },
        ],
      },
    ],
  }
  assert.deepEqual(RetrievalProgramResultSchema.parse(response), response)
})
