import assert from 'node:assert/strict'
import test from 'node:test'
import { Job, JobManager, JobStatus, MetaConfigSchema } from '../../packages/core/dist/index.js'

function jobRow(id, type, abortRequested) {
  return {
    id,
    type,
    parameters: {},
    state: {},
    abort_requested: abortRequested,
    timeout_seconds: 30,
    status: JobStatus.PENDING,
    created_at: new Date(),
    started_at: null,
    closed_at: null,
  }
}

function pending(id, type, abortRequested) {
  return Job.parse(jobRow(id, type, abortRequested))
}

function database(t, job, abortWhenClaimed) {
  const updates = []
  t.mock.method(Job, 'get', async () => job)
  t.mock.method(Job.dbApi, 'update', (fields) => ({
    eq() {
      return this
    },
    select() {
      if (fields.status === JobStatus.RUNNING)
        return {
          maybeSingle: async () => ({
            data: { ...job, status: JobStatus.RUNNING, abort_requested: abortWhenClaimed },
          }),
        }
      updates.push(fields.status)
      return Promise.resolve({ data: [{ id: job.id }] })
    },
  }))
  return updates
}

void test('an already cancelled pending Job closes without asking business eligibility or running', async (t) => {
  const type = `test.cancel.${crypto.randomUUID()}`
  const job = pending(1, type, true)
  const updates = database(t, job, true)
  const canHandle = t.mock.fn(() => false)
  const handle = t.mock.fn(async () => undefined)
  JobManager.registerHandler(type, { parameters: MetaConfigSchema, canHandle, handle })
  try {
    assert.equal(await JobManager.run(job.id), true)
    assert.equal(canHandle.mock.callCount(), 0)
    assert.equal(handle.mock.callCount(), 0)
    assert.deepEqual(updates, [JobStatus.ABORTED])
  } finally {
    JobManager.unregisterHandler(type)
  }
})

void test('a cancellation arriving during atomic claim prevents the handler from starting', async (t) => {
  const type = `test.cancel.${crypto.randomUUID()}`
  const job = pending(2, type, false)
  const updates = database(t, job, true)
  const handle = t.mock.fn(async () => undefined)
  JobManager.registerHandler(type, { parameters: MetaConfigSchema, canHandle: () => true, handle })
  try {
    assert.equal(await JobManager.run(job.id), true)
    assert.equal(handle.mock.callCount(), 0)
    assert.deepEqual(updates, [JobStatus.ABORTED])
  } finally {
    JobManager.unregisterHandler(type)
  }
})

void test('ordinary ineligible work remains pending', async (t) => {
  const type = `test.cancel.${crypto.randomUUID()}`
  const job = pending(3, type, false)
  const updates = database(t, job, false)
  const handle = t.mock.fn(async () => undefined)
  JobManager.registerHandler(type, { parameters: MetaConfigSchema, canHandle: () => false, handle })
  try {
    assert.equal(await JobManager.run(job.id), false)
    assert.equal(handle.mock.callCount(), 0)
    assert.deepEqual(updates, [])
  } finally {
    JobManager.unregisterHandler(type)
  }
})

void test('a page of unrelated pending jobs cannot permanently hide eligible work', async (t) => {
  const type = `test.page.${crypto.randomUUID()}`
  const requested = []
  const cursor = { id: 7, created_at: '2026-12-20T07:24:16.003123Z' }
  t.mock.method(Job, 'getPage', async (options) => {
    requested.push(options.cursor)
    if (!options.cursor)
      return {
        jobs: Array.from({ length: 100 }, (_, i) => pending(i + 7, 'other', false)),
        nextCursor: cursor,
      }
    return { jobs: [pending(6, type, false)], nextCursor: null }
  })
  const admitted = t.mock.method(JobManager, 'run', async () => true)
  JobManager.registerHandler(type, {
    parameters: MetaConfigSchema,
    canHandle: () => true,
    handle: async () => {},
  })
  try {
    await JobManager.check()
    await JobManager.check()
    assert.deepEqual(requested, [null, cursor])
    assert.deepEqual(
      admitted.mock.calls.map((call) => call.arguments),
      [[6]]
    )
  } finally {
    JobManager.unregisterHandler(type)
  }
})

void test('source summary reads the true count and separately locates an older open job', async (t) => {
  const rows = Array.from({ length: 22 }, (_, i) => ({
    ...jobRow(101 - i, 'test.source', false),
    created_at: '2026-12-24T07:00:00.000432+00:00',
    status: i === 21 ? 'running' : 'finished',
  }))
  const filters = []
  t.mock.method(Job.dbApi, 'from', () => {
    let candidates = rows
    let limit = 0
    return {
      select() {
        return this
      },
      order() {
        return this
      },
      limit(value) {
        limit = value
        return this
      },
      contains(key, filter) {
        assert.equal(key, 'parameters')
        assert.deepEqual(filter, { source: 8 })
        return this
      },
      in(key, values) {
        candidates = candidates.filter((job) => values.includes(job[key]))
        return this
      },
      or(filter) {
        filters.push(filter)
        candidates = candidates.slice(20)
        return this
      },
      throwOnError() {
        return { data: candidates.slice(0, limit), count: candidates.length }
      },
    }
  })
  const initial = await Job.getSourceOverview(8, 20)
  assert.equal(initial.count, 22)
  assert.equal(initial.open.id, 80)
  assert.deepEqual(initial.nextCursor, { created_at: rows[19].created_at, id: 82 })
  const next = await Job.getPage({ source: 8, cursor: initial.nextCursor })
  assert.deepEqual(
    next.jobs.map((job) => job.id),
    [81, 80]
  )
  assert.equal(next.nextCursor, null)
  assert.match(filters[0], /created_at.eq.2026-12-24T07:00:00.000432\+00:00,id.lt.82/)
})
