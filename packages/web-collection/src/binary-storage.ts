import {
  APIError,
  DBAPIClient,
  PostgreSQLBinaryStorage,
  Storage,
  WritableStorage,
  rawPostgrestFetch,
  type DatabaseTokenProvider,
} from '@inkcre/core'
import { z } from 'zod'

const poolType = 'writable_pool'
const poolConfig = z.strictObject({
  storage_ids: z
    .array(z.int32())
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length),
})

/** Binary drivers use the selected connection for both catalogue and byte operations. */
export class BinaryStorageClient {
  private readonly storages: DBAPIClient<'storages'>
  private readonly types: DBAPIClient<'storage_types'>
  private readonly url: string
  private readonly token: DatabaseTokenProvider

  constructor(url: string, token: DatabaseTokenProvider) {
    this.url = url
    this.token = token
    this.storages = new DBAPIClient('storages', undefined, 'inkcre', url, token)
    this.types = new DBAPIClient('storage_types', undefined, 'inkcre', url, token)
  }

  private async record(id: number) {
    const { data, error, status } = await this.storages.from().select().eq('id', id).single()
    if (error)
      throw new APIError([error.code, error.message].filter(Boolean).join(': '), status, error)
    return { ...data, config: z.record(z.string(), z.unknown()).parse(data.config) }
  }

  private open(row: ConstructorParameters<typeof Storage>[0]): WritableStorage<Uint8Array> {
    if (row.type === 'postgresql_binary') {
      return new PostgreSQLBinaryStorage(
        row,
        (path, options) =>
          rawPostgrestFetch(path, {
            ...options,
            baseUrl: this.url,
            tokenProvider: this.token,
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(20_000),
          }),
        new DBAPIClient('storage_blobs', undefined, 'inkcre', this.url, this.token)
      )
    }
    const Handler = Storage.getHandler(row.type)
    const handler = Handler && new Handler(row)
    if (!(handler instanceof WritableStorage))
      throw new Error(`此 Peer 没有可写存储能力：${row.type}。请选择支持的存储或保留链接。`)
    return handler as WritableStorage<Uint8Array>
  }

  async openStorage(id: number): Promise<WritableStorage<Uint8Array>> {
    return this.open(await this.record(id))
  }

  async listTargets(): Promise<{ id: number; label: string }[]> {
    const [instances, types] = await Promise.all([
      this.storages.from().select('id,type,nickname,config').order('id').throwOnError(),
      this.types.from().select('id').eq('writable', true).throwOnError(),
    ])
    const writable = new Set(types.data.map(({ id }) => id))
    const directIds = new Set(
      instances.data
        .filter(({ type }) => {
          const Handler = Storage.getHandler(type)
          return writable.has(type) && Handler?.prototype instanceof WritableStorage
        })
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

  async openWriteTarget(id: number): Promise<{ id: number; storage: WritableStorage<Uint8Array> }> {
    const target = await this.record(id)
    let row = target
    if (target.type === poolType) {
      const config = poolConfig.safeParse(target.config)
      if (!config.success) throw new Error(`可写存储池 ${id} 的成员配置无效。`)
      const members = config.data.storage_ids
      row = await this.record(members[Math.floor(Math.random() * members.length)]!)
      if (row.type === poolType) throw new Error(`存储池成员 ${row.id} 不能是存储池。`)
    }
    return { id: row.id, storage: this.open(row) }
  }
}
