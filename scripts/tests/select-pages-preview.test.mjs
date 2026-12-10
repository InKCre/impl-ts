import assert from 'node:assert/strict'
import test from 'node:test'
import { selectPagesPreview } from '../select-pages-preview.mjs'

const repo = 'InKCre/impl-ts'
const head = 'a'.repeat(40)
const pull = {
  state: 'open',
  base: { ref: 'main', repo: { full_name: repo } },
  head: { sha: head, repo: { full_name: repo } },
}

void test('Pages selects the exact open PR head and skips stale candidates', () => {
  assert.equal(selectPagesPreview(pull, repo, head), true)
  assert.equal(selectPagesPreview({ ...pull, state: 'closed' }, repo, head), false)
  assert.equal(selectPagesPreview(pull, repo, 'b'.repeat(40)), false)
})

void test('Pages fails when the authenticated PR response has a wrong target or repository', () => {
  for (const altered of [
    { ...pull, base: { ...pull.base, ref: 'other' } },
    { ...pull, head: { ...pull.head, repo: { full_name: 'fork/impl-ts' } } },
  ]) {
    assert.throws(() => selectPagesPreview(altered, repo, head), /Unexpected preview PR/)
  }
})
