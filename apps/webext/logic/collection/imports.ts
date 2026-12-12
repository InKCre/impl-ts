import { z } from 'zod'
import { browser, type Browser } from 'wxt/browser'
import { materialClient } from './database'
import { fetchMaterial } from './fetch'
import { coordinate, queueSubmission } from './outbox'
import { connection, idbResult, outboxItem, settings, transaction, updateOutbox } from './store'

const ItemSchema = z.object({
  key: z.string(),
  url: z.string(),
  title: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  recordAccepted: z.boolean().default(false),
})
export const ImportSchema = z.object({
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
  stage: z.enum(['record', 'record-wait', 'fetch', 'content-wait']).default('record'),
  requestId: z.uuid().optional(),
  sourceId: z.number().int().optional(),
  error: z.string().optional(),
})
export type ImportRun = z.infer<typeof ImportSchema>
type ImportItem = z.infer<typeof ItemSchema>
type BookmarkNode = Browser.bookmarks.BookmarkTreeNode
export async function importRuns(): Promise<ImportRun[]> {
  return transaction(['imports'], 'readonly', async (tx) =>
    z.array(ImportSchema).parse(await idbResult(tx.objectStore('imports').getAll()))
  )
}
async function readRun(id: string) {
  const raw = await transaction(['imports'], 'readonly', (tx) =>
    idbResult(tx.objectStore('imports').get(id))
  )
  if (!raw) throw new Error('导入任务不存在。')
  return ImportSchema.parse(raw)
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
const PreviewOptions = z.object({
  kind: ImportSchema.shape.kind,
  folder: z.string(),
  since: z.number().nonnegative(),
  until: z.number(),
  site: z.string(),
  minVisits: z.number().nonnegative(),
  fetchContent: z.boolean(),
})
export async function previewImport(input: unknown): Promise<ImportRun> {
  const options = PreviewOptions.parse(input)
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
    const run = await readRun(id)
    if (action === 'pause') run.state = 'paused'
    else {
      const pending = run.requestId ? await outboxItem(run.requestId) : undefined
      if (pending?.state === 'blocked')
        await updateOutbox({ ...pending, state: 'pending', error: undefined })
      if (action === 'retry') {
        run.remaining.push(...run.failures.map((failure) => failure.item))
        run.failures = []
      }
      run.state = 'running'
      delete run.error
    }
    await saveRun(run)
  })
}
export async function importStep(): Promise<boolean> {
  const run = (await importRuns()).find((entry) => entry.state === 'running')
  if (!run) return false
  const item = run.remaining[0]
  if (!item) {
    run.state = 'completed'
    await saveRun(run)
    return true
  }
  try {
    if (run.stage === 'record') return await submitItem(run, item)
    if (run.stage !== 'fetch') {
      const pending = run.requestId ? await outboxItem(run.requestId) : undefined
      if (!pending) throw new Error('本机提交记录缺失，请保留任务并检查存储。')
      if (pending.state === 'blocked') {
        run.state = 'paused'
        run.error = pending.error ?? '提交需要处理，材料仍保存在本机。'
        await persistProgress(run)
        return true
      }
      if (pending.state !== 'confirmed') return false
      if (run.stage === 'record-wait') {
        if (!pending.receipt) throw new Error('本机提交回执缺失，请保留任务并检查存储。')
        run.sourceId = pending.receipt.source_id
        if (!item.recordAccepted) run.counts.records++
        item.recordAccepted = true
        if (run.fetchContent) run.stage = 'fetch'
        else completeItem(run)
      } else {
        run.counts.content++
        completeItem(run)
      }
      await persistProgress(run)
      return true
    }
    const target = await connection(run.connectionId)
    if (run.sourceId === undefined) throw new Error('本机来源记录缺失，请保留任务并检查存储。')
    if (await materialClient(target).hasMaterial(run.sourceId)) {
      run.counts.existing++
      completeItem(run)
      await persistProgress(run)
      return true
    }
    return await submitItem(run, item, {
      storage_id: target.storageId,
      ...(await fetchMaterial(item.url)),
    })
  } catch (error) {
    run.failures.push({ item, error: error instanceof Error ? error.message : String(error) })
    completeItem(run)
    await persistProgress(run)
    return true
  }
}
function submitItem(
  run: ImportRun,
  item: ImportItem,
  content?: Awaited<ReturnType<typeof fetchMaterial>> & { storage_id: number }
) {
  return coordinate(async () => {
    if ((await readRun(run.id)).state !== 'running') return false
    run.requestId = crypto.randomUUID()
    run.stage = content ? 'content-wait' : 'record-wait'
    const source = { scope: run.scope, key: item.key, metadata: item.metadata }
    await queueSubmission(
      run.connectionId,
      {
        request_id: run.requestId,
        source,
        ...(content ? { mode: 'fixed' as const, ...content } : { mode: 'record' as const }),
      },
      { importCheckpoint: run }
    )
    return true
  })
}

function completeItem(run: ImportRun) {
  run.remaining.shift()
  run.stage = 'record'
  delete run.requestId
  delete run.sourceId
  if (!run.remaining.length) run.state = 'completed'
}
async function persistProgress(run: ImportRun) {
  await coordinate(async () => {
    if ((await readRun(run.id)).state === 'paused') run.state = 'paused'
    await saveRun(run)
  })
}
