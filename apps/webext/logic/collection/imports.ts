import { z } from 'zod'
import { browser, type Browser } from 'wxt/browser'
import { materialClient } from './database'
import { fetchMaterial } from './fetch'
import { coordinate, queueSubmission } from './outbox'
import { connection, idbResult, outboxItem, settings, transaction, updateOutbox } from './store'

const CheckpointSchema = z.object({
  stage: z.enum(['record', 'record-wait', 'fetch', 'content-wait']).default('record'),
  requestId: z.uuid().optional(),
  sourceId: z.number().int().optional(),
  error: z.string().optional(),
})
const ItemSchema = z.object({
  // A retry subset ends where the previously paused work begins.
  pausedCheckpoint: CheckpointSchema.optional(),
  key: z.string(),
  url: z.string(),
  title: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  recordAccepted: z.boolean().default(false),
})
export const ImportSchema = CheckpointSchema.extend({
  id: z.uuid(),
  connectionId: z.uuid(),
  kind: z.enum(['bookmarks', 'history']),
  scope: z.string(),
  state: z.enum(['preview', 'running', 'paused', 'completed']),
  fetchContent: z.boolean(),
  remaining: z.array(ItemSchema),
  failures: z.array(z.object({ item: ItemSchema, error: z.string() })),
  counts: z.object({
    total: z.number(),
    records: z.number(),
    content: z.number(),
    existing: z.number(),
  }),
})
export type ImportRun = z.infer<typeof ImportSchema>
type ImportItem = z.infer<typeof ItemSchema>
type BookmarkNode = Browser.bookmarks.BookmarkTreeNode
export async function importRuns(): Promise<ImportRun[]> {
  return transaction(['imports'], 'readonly', async (tx) =>
    z.array(ImportSchema).parse(await idbResult(tx.objectStore('imports').getAll()))
  )
}
async function saveRun(run: ImportRun) {
  await transaction(['imports'], 'readwrite', async (tx) => {
    await idbResult(tx.objectStore('imports').put(ImportSchema.parse(run), run.id))
  })
}
export async function bookmarkFolders() {
  const folders: { label: string; value: string }[] = [{ label: '全部书签', value: '' }]
  function visit(nodes: BookmarkNode[], path: string) {
    for (const node of nodes) {
      const label = [path, node.title].filter(Boolean).join(' / ')
      if (node.children) {
        folders.push({ label: label || '根目录', value: node.id })
        visit(node.children, label)
      }
    }
  }
  visit(await browser.bookmarks.getTree(), '')
  return folders
}
export async function previewImport(options: {
  kind: 'bookmarks' | 'history'
  folder: string
  since: number
  until: number
  site: string
  minVisits: number
  fetchContent: boolean
}): Promise<ImportRun> {
  const config = await settings()
  if (!config.activeConnectionId) throw new Error('请先加入信息库。')
  const items: ImportItem[] = []
  if (options.kind === 'bookmarks') {
    const roots = options.folder
      ? await browser.bookmarks.getSubTree(options.folder)
      : await browser.bookmarks.getTree()
    function visit(nodes: BookmarkNode[], path: string[]) {
      for (const node of nodes) {
        if (node.url && /^https?:\/\//.test(node.url))
          items.push({
            key: node.id,
            url: node.url,
            title: node.title,
            recordAccepted: false,
            metadata: {
              url: node.url,
              title: node.title,
              native_id: node.id,
              folder: path,
              added_at: node.dateAdded ? new Date(node.dateAdded).toISOString() : undefined,
            },
          })
        if (node.children) visit(node.children, [...path, node.title].filter(Boolean))
      }
    }
    visit(roots, [])
  } else {
    const history = await browser.history.search({
      text: '',
      startTime: options.since,
      endTime: options.until,
      maxResults: 10_000,
    })
    if (history.length >= 10_000)
      throw new Error('此范围达到 10,000 条预览上限，请缩小日期范围后分别导入。')
    for (const item of history)
      if (item.url && /^https?:\/\//.test(item.url) && (item.visitCount ?? 0) >= options.minVisits)
        items.push({
          key: item.id,
          url: item.url,
          title: item.title ?? '',
          recordAccepted: false,
          metadata: {
            url: item.url,
            title: item.title,
            native_id: item.id,
            last_visited_at: item.lastVisitTime
              ? new Date(item.lastVisitTime).toISOString()
              : undefined,
            visit_count: item.visitCount,
            typed_count: item.typedCount,
          },
        })
  }
  const selected = items.filter(
    (item) => !options.site || new URL(item.url).hostname === options.site
  )
  if (selected.length > 10_000) throw new Error('请选择更小的书签目录；一次最多预览 10,000 条。')
  const run = ImportSchema.parse({
    id: crypto.randomUUID(),
    connectionId: config.activeConnectionId,
    kind: options.kind,
    scope: `browser-${options.kind}:${config.profileId}`,
    state: 'preview',
    fetchContent: options.fetchContent,
    remaining: selected,
    failures: [],
    counts: { total: selected.length, records: 0, content: 0, existing: 0 },
  })
  await saveRun(run)
  return run
}
export async function changeImport(id: string, action: 'start' | 'pause' | 'resume' | 'retry') {
  await coordinate(async () => {
    const run = (await importRuns()).find((entry) => entry.id === id)
    if (!run) throw new Error('导入任务不存在。')
    if (action === 'pause') {
      if (run.state !== 'running') return
      run.state = 'paused'
    } else {
      if (action === 'retry') {
        if (run.state === 'running' || !run.failures.length) return
        const next = run.remaining[0]
        if (next) next.pausedCheckpoint = CheckpointSchema.parse(run)
        run.remaining.unshift(...run.failures.map(({ item }) => item))
        run.failures = []
        resetCheckpoint(run)
      } else if (action === 'resume') {
        if (run.state !== 'paused') return
        const pending = run.requestId ? await outboxItem(run.requestId) : undefined
        if (pending?.state === 'blocked')
          await updateOutbox({ ...pending, state: 'pending', error: undefined })
      } else if (run.state !== 'preview') return
      run.state = 'running'
      delete run.error
    }
    await saveRun(run)
  })
}
// A receipt can settle a paused item without authorizing the next fetch or submission.
async function settleSubmission(run: ImportRun): Promise<boolean> {
  const pending = run.requestId ? await outboxItem(run.requestId) : undefined
  if (!pending || pending.state === 'blocked') {
    const error = pending
      ? (pending.error ?? '提交需要处理，材料仍保存在本机。')
      : '本机提交记录缺失，请保留任务并检查存储。'
    if (run.state === 'paused' && run.error === error) return false
    run.state = 'paused'
    run.error = error
  } else {
    if (pending.state !== 'confirmed') return false
    delete run.error
    if (run.stage === 'record-wait') {
      run.sourceId = pending.receipt!.source_id
      const item = run.remaining[0]!
      if (!item.recordAccepted) run.counts.records++
      item.recordAccepted = true
      if (run.fetchContent) run.stage = 'fetch'
      else completeItem(run)
    } else {
      run.counts.content++
      completeItem(run)
    }
  }
  await saveRun(run)
  return true
}
export async function importStep(): Promise<boolean> {
  const run = await coordinate(async () => {
    for (const entry of await importRuns()) {
      if (entry.state !== 'running' && entry.state !== 'paused') continue
      if (entry.stage === 'record-wait' || entry.stage === 'content-wait') {
        if (await settleSubmission(entry)) return true
      } else if (entry.state === 'running') return entry
    }
    return false
  })
  if (typeof run === 'boolean') return run
  const item = run.remaining[0]
  if (!item) {
    run.state = 'completed'
    await saveRun(run)
    return true
  }
  try {
    if (run.stage === 'record') {
      return await coordinate(async () => {
        const latest = (await importRuns()).find((entry) => entry.id === run.id)!
        if (latest.state !== 'running' || latest.remaining[0]?.key !== item.key) return false
        run.requestId = crypto.randomUUID()
        run.stage = 'record-wait'
        await queueSubmission(
          run.connectionId,
          {
            request_id: run.requestId,
            mode: 'record',
            source: { scope: run.scope, key: item.key, metadata: item.metadata },
          },
          { importCheckpoint: run }
        )
        return true
      })
    }
    const target = await connection(run.connectionId)
    if (await materialClient(target).hasMaterial(run.sourceId!)) {
      run.counts.existing++
      completeItem(run)
      await persistProgress(run, item.key)
      return true
    }
    const fetched = await fetchMaterial(item.url)
    return await coordinate(async () => {
      const latest = (await importRuns()).find((entry) => entry.id === run.id)!
      if (latest.state !== 'running' || latest.remaining[0]?.key !== item.key) return false
      run.requestId = crypto.randomUUID()
      run.stage = 'content-wait'
      await queueSubmission(
        run.connectionId,
        {
          request_id: run.requestId,
          mode: 'fixed',
          source: { scope: run.scope, key: item.key, metadata: item.metadata },
          storage_id: target.storageId,
          material: fetched.material,
          parts: fetched.parts,
        },
        { importCheckpoint: run }
      )
      return true
    })
  } catch (error) {
    run.failures.push({ item, error: error instanceof Error ? error.message : String(error) })
    completeItem(run)
    await persistProgress(run, item.key)
    return true
  }
}
function resetCheckpoint(run: ImportRun) {
  run.stage = 'record'
  delete run.requestId
  delete run.sourceId
  delete run.error
}
function completeItem(run: ImportRun) {
  run.remaining.shift()
  resetCheckpoint(run)
  const next = run.remaining[0]
  if (!next) run.state = 'completed'
  else if (next.pausedCheckpoint) {
    Object.assign(run, next.pausedCheckpoint)
    delete next.pausedCheckpoint
    run.state = 'paused'
  }
}
async function persistProgress(run: ImportRun, processedKey: string) {
  await coordinate(async () => {
    const latest = (await importRuns()).find((entry) => entry.id === run.id)!
    if (latest.remaining[0]?.key !== processedKey) return
    if (latest.state === 'paused' && run.state !== 'completed') run.state = 'paused'
    await saveRun(run)
  })
}
