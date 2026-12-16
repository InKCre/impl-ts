import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  RetrievalProgramResultSchema,
  RetrievalProgramSchema,
  RetrievalReasonSchema,
  RetrievalStepSchema,
} from '../../packages/core/src/retrieval-program/schema.ts'

const corpus = JSON.parse(
  readFileSync(
    new URL('../../docs/_shared/contracts/retrieval-program.corpus.json', import.meta.url),
    'utf8'
  )
) as {
  topology: { blocks: string[]; relations: { alias: string }[] }
  scenarios: { name: string; program: unknown; assert: unknown }[]
  invalid: { name: string; program: unknown }[]
}

// SDK 测试不建图，按语料声明的插入顺序映射到模拟数据库 ID。
const entityIds = new Map<string, string>([
  ...corpus.topology.blocks.map(
    (alias, index) => [`block:${alias}`, `block:${index + 1}`] as const
  ),
  ...corpus.topology.relations.map(
    ({ alias }, index) => [`relation:${alias}`, `relation:${index + 1}`] as const
  ),
])

function withDatabaseIds(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value), (_key, field: unknown) =>
    typeof field === 'string' ? (entityIds.get(field) ?? field) : field
  ) as unknown
}

// 语料断言仅覆盖比对字段，实际 HTTP 响应还必须提供 deterministic。
const CorpusAssertionSchema = RetrievalProgramResultSchema.omit({ deterministic: true })

for (const scenario of corpus.scenarios) {
  void test(`retrieval contract: ${scenario.name}`, () => {
    const program = withDatabaseIds(scenario.program)
    const expected = withDatabaseIds(scenario.assert)
    assert.deepEqual(RetrievalProgramSchema.parse(program), program)
    assert.deepEqual(CorpusAssertionSchema.parse(expected), expected)
  })
}

for (const scenario of corpus.invalid) {
  void test(`retrieval contract rejects: ${scenario.name}`, () => {
    assert.equal(RetrievalProgramSchema.safeParse(withDatabaseIds(scenario.program)).success, false)
  })
}

void test('fusion weights are nonnegative and correspond one to one to its inputs', () => {
  const step = { id: 'f', op: 'fuse', inputs: ['a', 'b'] }
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [0, 1.5] }).success, true)
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [-1, 1] }).success, false)
  assert.equal(RetrievalStepSchema.safeParse({ ...step, weights: [1] }).success, false)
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
