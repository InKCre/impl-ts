import { z } from 'zod'
import {
  MaterialReceiptSchema,
  SubmitMaterialSchema,
  validateSubmission,
  type SubmitMaterial,
} from './schema'
import type { ImportRun } from './imports'

export const ConnectionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  url: z.url(),
  secret: z
    .string()
    .refine(
      (value) => new TextEncoder().encode(value).byteLength >= 32,
      '密钥至少需要 32 UTF-8 bytes'
    ),
  peerId: z.uuid(),
  storageId: z.number().int(),
})
export type Connection = z.infer<typeof ConnectionSchema>
export const SettingsSchema = z.object({
  profileId: z.uuid(),
  activeConnectionId: z.uuid().nullable().default(null),
  paused: z.boolean().default(false),
  renewPeerLease: z.boolean().default(false),
  origins: z.array(z.string()).default([]),
  excluded: z.array(z.string()).default([]),
})
export type CollectionSettings = z.infer<typeof SettingsSchema>
const Entry = z.object({
  id: z.uuid(),
  connectionId: z.uuid(),
  createdAt: z.number(),
  automatic: z.boolean(),
  url: z.string(),
  importId: z.uuid().optional(),
  observationKey: z.string().optional(),
})
export const OutboxItemSchema = z
  .discriminatedUnion('state', [
    Entry.extend({
      state: z.enum(['pending', 'sending', 'blocked']),
      command: SubmitMaterialSchema,
      manualRetry: z.literal(true).optional(),
      error: z.string().optional(),
    }),
    Entry.extend({
      state: z.literal('confirmed'),
      receipt: MaterialReceiptSchema,
      command: z.undefined().optional(),
    }),
  ])
  .refine(
    (item) => item.id === (item.state === 'confirmed' ? item.receipt : item.command).request_id,
    '本机请求标识不匹配。'
  )
export type OutboxItem = z.infer<typeof OutboxItemSchema>

let database: Promise<IDBDatabase> | undefined
function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('inkcre-webext-collection', 1)
    request.onupgradeneeded = () => {
      for (const name of ['settings', 'connections', 'outbox', 'imports', 'legacy'])
        request.result.createObjectStore(name)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('请关闭旧的扩展设置页面后重试。'))
  })
  return database
}
export function idbResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function transaction<T>(
  stores: string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => Promise<T>
): Promise<T> {
  const tx = (await openDatabase()).transaction(stores, mode)
  const completed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('本机保存事务已取消。'))
    tx.onerror = () => reject(tx.error)
  })
  try {
    const result = await action(tx)
    await completed
    return result
  } catch (error) {
    try {
      tx.abort()
    } catch {}
    await completed.catch(() => undefined)
    throw error
  }
}
export function readLocal(store: string, id: string): Promise<unknown> {
  return transaction([store], 'readonly', (tx) => idbResult(tx.objectStore(store).get(id)))
}
export function readAll(store: string): Promise<unknown[]> {
  return transaction([store], 'readonly', (tx) => idbResult(tx.objectStore(store).getAll()))
}
type LocalRecords = { settings: CollectionSettings; imports: ImportRun; outbox: OutboxItem }
export function putLocal<K extends keyof LocalRecords>(
  store: K,
  id: string,
  value: LocalRecords[K]
) {
  return transaction([store], 'readwrite', (tx) => idbResult(tx.objectStore(store).put(value, id)))
}
export async function initializeSettings(): Promise<void> {
  await transaction(['settings'], 'readwrite', async (tx) => {
    const store = tx.objectStore('settings')
    const saved: unknown = await idbResult(store.get('current'))
    const settings = SettingsSchema.partial({ profileId: true })
      .passthrough()
      .parse(saved ?? {})
    if (!settings.profileId)
      await idbResult(store.put({ ...settings, profileId: crypto.randomUUID() }, 'current'))
  })
}
async function readSettings(tx: IDBTransaction) {
  return SettingsSchema.parse(await idbResult(tx.objectStore('settings').get('current')))
}
export function settings(): Promise<CollectionSettings> {
  return transaction(['settings'], 'readonly', readSettings)
}
export async function setSettings(value: CollectionSettings): Promise<void> {
  await putLocal('settings', 'current', SettingsSchema.parse(value))
}
export async function connections(): Promise<Connection[]> {
  return z.array(ConnectionSchema).parse(await readAll('connections'))
}
export async function connection(id: string): Promise<Connection> {
  const raw = await readLocal('connections', id)
  if (!raw) throw new Error('原信息库的凭据不可用；待发送材料仍留在本机。')
  return ConnectionSchema.parse(raw)
}
export async function saveConnection(value: Connection): Promise<void> {
  const parsed = ConnectionSchema.parse(value)
  await transaction(['connections', 'settings'], 'readwrite', async (tx) => {
    const previous = await idbResult(tx.objectStore('connections').get(parsed.id))
    if (previous && previous.peerId !== parsed.peerId)
      throw new Error('修改连接不能更换本 Peer 身份。')
    await idbResult(tx.objectStore('connections').put(parsed, parsed.id))
    const config = await readSettings(tx)
    await idbResult(
      tx.objectStore('settings').put({ ...config, activeConnectionId: parsed.id }, 'current')
    )
  })
}
const Outbox = z.array(OutboxItemSchema)
export async function outbox(): Promise<OutboxItem[]> {
  return Outbox.parse(await readAll('outbox'))
}
export async function outboxItem(id: string) {
  return OutboxItemSchema.optional().parse(await readLocal('outbox', id))
}
export async function updateOutbox(item: OutboxItem): Promise<void> {
  await putLocal('outbox', item.id, OutboxItemSchema.parse(item))
}
export const ImportStatus = z.object({
  state: z.enum(['preview', 'running', 'paused', 'completed']),
})
const ImportRequest = ImportStatus.extend({ requestId: z.uuid().optional() }).optional()
export async function importRequestActive(id: string, requestId: string) {
  const run = ImportRequest.parse(await readLocal('imports', id))
  return run?.state === 'running' && run.requestId === requestId
}
export function allowsAutomatic(config: CollectionSettings, url: string): boolean {
  const origin = new URL(url).origin
  return (
    !config.paused &&
    config.origins.includes(origin) &&
    !config.excluded.some((rule) => url === rule || origin === rule)
  )
}

export async function queueSubmission(
  connectionId: string,
  value: SubmitMaterial,
  checkpoint?: Extract<ImportRun, { requestId: string }>
): Promise<string> {
  const command = validateSubmission(value)
  const automatic = command.mode === 'current'
  const url =
    command.material?.url ??
    (typeof command.source.metadata.url === 'string' ? command.source.metadata.url : '')
  const item: OutboxItem = {
    id: command.request_id,
    connectionId,
    createdAt: Date.now(),
    state: 'pending',
    automatic,
    url,
    importId: checkpoint?.id,
    observationKey: automatic ? `${connectionId}:${url}` : undefined,
    command,
  }
  await transaction(['outbox', 'settings', 'connections', 'imports'], 'readwrite', async (tx) => {
    if (automatic && !allowsAutomatic(await readSettings(tx), url))
      throw new Error('此页面的自动采集已暂停或排除。')
    if (!(await idbResult(tx.objectStore('connections').get(connectionId))))
      throw new Error('请先加入信息库。')
    const store = tx.objectStore('outbox')
    const pending = [item]
    for (const entry of Outbox.parse(await idbResult(store.getAll()))) {
      if (entry.id === item.id) throw new Error('提交已经存在。')
      if (
        automatic &&
        entry.observationKey === item.observationKey &&
        (entry.state === 'pending' || entry.state === 'confirmed')
      )
        await idbResult(store.delete(entry.id))
      else if (entry.state !== 'confirmed') pending.push(entry)
    }
    if (
      pending.length > 200 ||
      new TextEncoder().encode(JSON.stringify(pending)).byteLength > 128 * 1024 * 1024
    )
      throw new Error('本机待发送队列已满。已排队材料保留，请恢复发送后再保存。')
    await idbResult(store.add(item, item.id))
    if (checkpoint) await idbResult(tx.objectStore('imports').put(checkpoint, checkpoint.id))
  })
  return item.id
}
