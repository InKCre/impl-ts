import assert from 'node:assert/strict'
import test from 'node:test'
import { checkedPreviewPull, selectPagesPreview } from '../select-pages-preview.mjs'

const repo = 'InKCre/impl-ts'
const head = 'a'.repeat(40)
const pull = {
  number: 273,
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

const checks = {
  name: 'App checks',
  path: '.github/workflows/ci.yml',
  conclusion: 'success',
  event: 'pull_request',
  head_repository: { full_name: repo },
  head_sha: head,
  pull_requests: [{ number: pull.number }],
}

function select(run, candidates = [pull]) {
  const target = { owner: 'InKCre', repo: 'impl-ts' }
  const github = {
    rest: {
      actions: {
        async getWorkflowRun(params) {
          assert.deepEqual(params, { ...target, run_id: 42 })
          return { data: run }
        },
      },
      repos: {
        async listPullRequestsAssociatedWithCommit(params) {
          assert.deepEqual(params, { ...target, commit_sha: head })
          return { data: candidates }
        },
      },
    },
  }
  return checkedPreviewPull(github, target, 42)
}

void test('a failed check skips the preview, then a successful retry selects the same head', async () => {
  for (const override of [
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { event: 'workflow_dispatch' },
    { head_repository: { full_name: 'fork/impl-ts' } },
  ]) {
    assert.equal(await select({ ...checks, ...override }), undefined)
  }
  assert.equal(await select(checks), pull)
})

void test('the preview must match both the validation workflow and its current internal PR', async () => {
  await assert.rejects(select({ ...checks, path: '.github/workflows/other.yml' }), /Unexpected/)
  assert.equal(
    await select(checks, [
      { ...pull, number: 888 },
      { ...pull, state: 'closed' },
      { ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } },
      { ...pull, head: { ...pull.head, repo: { full_name: 'fork/impl-ts' } } },
      { ...pull, base: { ...pull.base, ref: 'other' } },
    ]),
    undefined
  )
})
