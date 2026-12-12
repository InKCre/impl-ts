import { z } from 'zod'
import { browser, type Browser } from 'wxt/browser'
import { materialClient } from './database'
import { fetchMaterial } from './fetch'
import { coordinate, retryBlocked } from './outbox'
import {
  connection,
  importState,
  ImportStatus,
  readAll,
  readLocal,
  putLocal,
  outboxItem,
  settings,
  queueSubmission,
} from './store'

const ItemSchema = z.object({
  key: z.string(),
  url: z.string(),
  title: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  recordAccepted: z.boolean().default(false),
})
const Run = ImportStatus.extend({
  id: z.uuid(),
  connectionId: z.uuid(),
  kind: z.enum(['bookmarks', 'history']),
  scope: z.string(),
  fetchContent: z.boolean(),
  remaining: z.array(ItemSchema),
  failures: z.array(z.object({ item: ItemSchema, error: z.string() })),
  counts: z.object({
    total: z.number(),
    records: z.number(),
    content: z.number(),
    existing: z.number(),
  }),
  error: z.string().optional(),
})
export const ImportSchema = z.discriminatedUnion('stage', [
  Run.extend({ stage: z.literal('record') }),
  Run.extend({ stage: z.enum(['record-wait', 'content-wait']), requestId: z.uuid() }),
  Run.extend({ stage: z.literal('fetch'), sourceId: z.number().int() }),
])
export type ImportRun = z.infer<typeof ImportSchema>
type ImportItem = z.infer<typeof ItemSchema>
type BookmarkNode = Browser.bookmarks.BookmarkTreeNode
export async function importRuns(): Promise<ImportRun[]> {
  return z.array(ImportSchema).parse(await readAll('imports'))
}
async function saveRun(run: ImportRun) {
  await putLocal('imports', run.id, ImportSchema.parse(run))
}
function visitBookmarks(
  nodes: BookmarkNode[],
  visit: (node: BookmarkNode, path: string[]) => void,
  path: string[] = []
) {
  for (const node of nodes) {
    visit(node, path)
    if (node.children) visitBookmarks(node.children, visit, [...path, node.title].filter(Boolean))
  }
}
export async function bookmarkFolders() {
  const folders = [{ label: '全部书签', value: '' }]
  visitBookmarks(await browser.bookmarks.getTree(), (node, path) => {
    if (node.children)
      folders.push({
        label: [...path, node.title].filter(Boolean).join(' / ') || '根目录',
        value: node.id,
      })
  })
  return folders
}
const PreviewOptions = z.object({
  kind: Run.shape.kind,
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
  const selected: ImportItem[] = []
  function include(
    { id, url, title }: BookmarkNode | Browser.history.HistoryItem,
    metadata: ImportItem['metadata']
  ) {
    if (!url || !/^https?:\/\//.test(url)) return
    if (options.site && new URL(url).hostname !== options.site) return
    selected.push({
      key: id,
      url,
      title: title ?? '',
      recordAccepted: false,
      metadata: { url, title, native_id: id, ...metadata },
    })
  }
  if (options.kind === 'bookmarks') {
    const roots = options.folder
      ? await browser.bookmarks.getSubTree(options.folder)
      : await browser.bookmarks.getTree()
    visitBookmarks(roots, (node, folder) =>
      include(node, {
        folder,
        added_at: node.dateAdded ? new Date(node.dateAdded).toISOString() : undefined,
      })
    )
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
      if ((item.visitCount ?? 0) >= options.minVisits)
        include(item, {
          last_visited_at: item.lastVisitTime
            ? new Date(item.lastVisitTime).toISOString()
            : undefined,
          visit_count: item.visitCount,
          typed_count: item.typedCount,
        })
  }
  if (selected.length > 10_000) throw new Error('请选择更小的书签目录；一次最多预览 10,000 条。')
  const run = ImportSchema.parse({
    id: crypto.randomUUID(),
    connectionId: config.activeConnectionId,
    kind: options.kind,
    scope: `browser-${options.kind}:${config.profileId}`,
    state: 'preview',
    stage: 'record',
    fetchContent: options.fetchContent,
    remaining: selected,
    failures: [],
    counts: { total: selected.length, records: 0, content: 0, existing: 0 },
  })
  await saveRun(run)
  return run
}
export async function changeImport(id: string, action: 'start' | 'pause' | 'resume' | 'retry') {
  const run = ImportSchema.optional().parse(await readLocal('imports', id))
  if (!run) throw new Error('导入任务不存在。')
  if (action === 'pause') return saveRun({ ...run, state: 'paused' })
  if ('requestId' in run) await retryBlocked(await outboxItem(run.requestId))
  if (action === 'retry') {
    run.remaining.push(...run.failures.map((failure) => failure.item))
    run.failures = []
  }
  await saveRun({ ...run, state: 'running', error: undefined })
}
export async function importStep(): Promise<boolean> {
  for (const run of await importRuns()) {
    if (run.state !== 'running') continue
    const item = run.remaining[0]
    if (!item) return persistProgress({ ...run, state: 'completed' })
    try {
      if (run.stage === 'record') return await submitItem(run, item)
      if (run.stage === 'fetch') {
        const target = await connection(run.connectionId)
        if (!(await materialClient(target).hasMaterial(run.sourceId)))
          return await submitItem(run, item, {
            storage_id: target.storageId,
            ...(await fetchMaterial(item.url)),
          })
        run.counts.existing++
      } else {
        const pending = await outboxItem(run.requestId)
        if (!pending || pending.state === 'blocked')
          return persistProgress({
            ...run,
            state: 'paused',
            error: pending?.error ?? '请检查本机提交记录后继续。',
          })
        if (pending.state !== 'confirmed') continue
        if (run.stage === 'content-wait') run.counts.content++
        else {
          if (!item.recordAccepted) run.counts.records++
          item.recordAccepted = true
          if (run.fetchContent)
            return persistProgress({
              ...run,
              stage: 'fetch',
              sourceId: pending.receipt.source_id ?? pending.receipt.root_id,
            })
        }
      }
    } catch (error) {
      run.failures.push({ item, error: error instanceof Error ? error.message : String(error) })
    }
    run.remaining.shift()
    return persistProgress({
      ...run,
      stage: 'record',
      state: run.remaining.length ? 'running' : 'completed',
    })
  }
  return false
}
function submitItem(
  run: ImportRun,
  item: ImportItem,
  content?: Awaited<ReturnType<typeof fetchMaterial>> & { storage_id: number }
) {
  return coordinate(async () => {
    if ((await importState(run.id)) !== 'running') return false
    const requestId = crypto.randomUUID()
    const source = { scope: run.scope, key: item.key, metadata: item.metadata }
    await queueSubmission(
      run.connectionId,
      {
        request_id: requestId,
        source,
        ...(content ? { mode: 'fixed' as const, ...content } : { mode: 'record' as const }),
      },
      { ...run, requestId, stage: content ? 'content-wait' : 'record-wait' }
    )
    return true
  })
}

async function persistProgress(run: ImportRun) {
  await coordinate(async () => {
    if ((await importState(run.id)) === 'paused') run.state = 'paused'
    await saveRun(run)
  })
  return true
}
