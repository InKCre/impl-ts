import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  RetrievalProgramResultSchema,
  RetrievalProgramSchema,
} from '../../packages/core/src/retrieval-program/schema.ts'

const corpus = JSON.parse(
  readFileSync(
    new URL('../../docs/_shared/contracts/retrieval-program.corpus.json', import.meta.url),
    'utf8'
  )
) as {
  scenarios: { name: string; program: unknown; assert: unknown }[]
  invalid: { name: string; program: unknown }[]
}

// 语料断言仅覆盖比对字段，实际 HTTP 响应还必须提供 deterministic。
const CorpusAssertionSchema = RetrievalProgramResultSchema.omit({ deterministic: true })

for (const scenario of corpus.scenarios) {
  void test(`retrieval contract: ${scenario.name}`, () => {
    assert.deepEqual(RetrievalProgramSchema.parse(scenario.program), scenario.program)
    assert.deepEqual(CorpusAssertionSchema.parse(scenario.assert), scenario.assert)
  })
}

for (const scenario of corpus.invalid) {
  void test(`retrieval contract rejects: ${scenario.name}`, () => {
    assert.equal(RetrievalProgramSchema.safeParse(scenario.program).success, false)
  })
}
