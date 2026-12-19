import { z } from 'zod'
import { APIError, DatabaseClient, type DatabaseConnection } from '../../base/client'
import type { RelationRow } from '../../database'
import { getBlockStoragePointer } from '../file-content'
import { PostgreSQLBlobStorage } from './blob'

type StorageBlock = Pick<RelationRow<'blocks'>, 'id' | 'storage' | 'content'>
type StorageRecord = Omit<RelationRow<'storages'>, 'config'> & { config: Record<string, unknown> }

// Depend only on the host's registry contract. Its database defaults and UI types
// must not be part of the standalone SDK.
type WritableRegistry = (abstract new (row: StorageRecord) => object) & {
  getHandler(type: string): (new (row: StorageRecord) => object) | undefined
}
type WritableHandler = Pick<
  PostgreSQLBlobStorage,
  'createRawContent' | 'updateRawContent' | 'deleteRawContent'
> & {
  getRawContent(block: StorageBlock): Promise<Uint8Array>
}

const poolType = 'writable_pool'
const poolConfig = z.strictObject({
  storage_ids: z
    .array(z.int32())
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length),
})

export async function readStorageRecord(client: DatabaseClient<'storages'>, id: number) {
  const { data, error, status } = await client.from().select().eq('id', id).single()
  if (error)
    throw new APIError([error.code, error.message].filter(Boolean).join(': '), status, error)
  return data
}

/** Resolve writable instances against one connection. Only physical ids belong on Blocks. */
export class WritableStorageCatalog {
  private readonly storages: DatabaseClient<'storages'>
  private readonly types: DatabaseClient<'storage_types'>
  private readonly postgres: PostgreSQLBlobStorage

  // The host owns the registry, including handlers installed at runtime.
  constructor(
    connection: DatabaseConnection,
    private readonly registry: WritableRegistry
  ) {
    const fetcher = connection.fetch ?? globalThis.fetch
    this.postgres = PostgreSQLBlobStorage.forConnection({
      ...connection,
      fetch: (input, init) =>
        fetcher(input, {
          ...init,
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(20_000),
        }),
    })
    this.storages = new DatabaseClient('storages', undefined, connection)
    this.types = new DatabaseClient('storage_types', undefined, connection)
  }

  private handler(type: string) {
    const Handler = this.registry.getHandler(type)
    return Handler?.prototype instanceof this.registry ? Handler : undefined
  }

  private open(row: RelationRow<'storages'>) {
    if (row.type === 'postgresql_binary') return this.postgres
    const Handler = this.handler(row.type)
    if (!Handler)
      throw new Error(`此 Peer 没有可写存储能力：${row.type}。请选择支持的存储或保留链接。`)
    return new Handler({
      ...row,
      config: z.record(z.string(), z.unknown()).parse(row.config),
    }) as WritableHandler
  }

  async getRawContent(block: StorageBlock) {
    if (block.storage == null) throw new Error('内联块没有外部存储。')
    const storage = this.open(await readStorageRecord(this.storages, block.storage))
    return storage instanceof PostgreSQLBlobStorage
      ? storage.getRawContent(getBlockStoragePointer(block))
      : storage.getRawContent(block)
  }

  async listTargets() {
    const [instances, types] = await Promise.all([
      this.storages.from().select('id,type,nickname,config').order('id').throwOnError(),
      this.types.from().select('id').eq('writable', true).throwOnError(),
    ])
    const writable = new Set(types.data.map(({ id }) => id))
    const directIds = new Set(
      instances.data
        .filter(
          ({ type }) => writable.has(type) && (type === 'postgresql_binary' || this.handler(type))
        )
        .map(({ id }) => id)
    )
    return instances.data
      .filter(({ id, type, config }) => {
        if (directIds.has(id)) return true
        if (type !== poolType || !writable.has(type)) return false
        const pool = poolConfig.safeParse(config)
        return pool.success && pool.data.storage_ids.every((member) => directIds.has(member))
      })
      .map(({ id, type, nickname }) => ({ id, label: `${nickname || type} · ${id}` }))
  }

  async openWriteTarget(id: number) {
    let row = await readStorageRecord(this.storages, id)
    if (row.type === poolType) {
      const config = poolConfig.safeParse(row.config)
      if (!config.success) throw new Error(`可写存储池 ${id} 的成员配置无效。`)
      const members = config.data.storage_ids
      row = await readStorageRecord(
        this.storages,
        members[Math.floor(Math.random() * members.length)]!
      )
      if (row.type === poolType) throw new Error(`存储池成员 ${row.id} 不能是存储池。`)
    }
    return { id: row.id, storage: this.open(row) }
  }
}
