import { z } from 'zod'
import { Z } from 'zod-class'
import { DBAPIClient } from '../../base/db-api'
import type { RelationRow } from '../../database'
import { getBlockStoragePointer } from '../file-content'
import { readStorageRecord } from './catalog'

export type StorageTypeRef = string
export const StorageTypeRefZ = z.string()

export type StorageRef = number
export const StorageRefZ = z.number()

export interface IStorageBlock {
  id: number
  storage: number | null
  content: string
}

export class StorageType extends Z.class({
  id: StorageTypeRefZ,
  description: z.string().optional(),
  writable: z.boolean().default(false),
  config_schema: z.record(z.string(), z.unknown()).optional().default({}),
}) {
  static dbApi: DBAPIClient<'storage_types', StorageType> = new DBAPIClient<
    'storage_types',
    StorageType
  >('storage_types', StorageType)

  static async get(id: StorageTypeRef): Promise<StorageType> {
    return StorageType.parse(
      (await this.dbApi.from().select().eq('id', id).single().throwOnError()).data
    )
  }

  static async getAll(): Promise<StorageType[]> {
    return (await this.dbApi.from().select().throwOnError()).data.map((item) =>
      StorageType.parse(item)
    )
  }
}

type StorageOptions = {
  id?: StorageRef
  type: StorageTypeRef
  nickname?: string | null
  config?: Record<string, unknown>
}
type StorageHandler = new (data: StorageOptions) => Storage

export class Storage<RawContentT = unknown> {
  readonly id?: StorageRef
  readonly type: StorageTypeRef
  readonly nickname: string | null
  readonly config: Record<string, unknown>

  private static storageClasses: Map<StorageTypeRef, StorageHandler> = new Map()
  private static dbApi: DBAPIClient<'storages'> = new DBAPIClient<'storages'>('storages')

  static register(type: StorageTypeRef, handler: StorageHandler): void {
    this.storageClasses.set(type, handler)
  }

  static getHandler(type: StorageTypeRef): StorageHandler | undefined {
    return this.storageClasses.get(type)
  }

  static getRegisteredTypes(): StorageTypeRef[] {
    return Array.from(this.storageClasses.keys())
  }

  static async get<RawContentT = unknown>(id: StorageRef): Promise<Storage<RawContentT>> {
    const storageRecord = Storage.fromRow(await readStorageRecord(this.dbApi, id))
    const Handler = Storage.getHandler(storageRecord.type)
    if (!Handler) {
      throw new Error(`No handler registered for storage type: ${storageRecord.type}`)
    }
    return new Handler(storageRecord) as Storage<RawContentT>
  }

  static async getAll(): Promise<Storage[]> {
    return (await this.dbApi.from().select().throwOnError()).data.map((row) => Storage.fromRow(row))
  }

  private static fromRow(row: RelationRow<'storages'> | null): Storage {
    if (!row) throw new Error('Storage relation returned no row.')
    return new Storage({
      ...row,
      config: z.record(z.string(), z.unknown()).parse(row.config),
    })
  }

  constructor(data: StorageOptions) {
    this.id = data.id
    this.type = data.type
    this.nickname = data.nickname ?? null
    this.config = data.config ?? {}
  }

  async getRawContent(block: IStorageBlock): Promise<RawContentT> {
    const pointer = getBlockStoragePointer(block)
    return this._getRawContent(pointer === block.content ? block : { ...block, content: pointer })
  }

  // Unbound catalog entries have no byte driver.
  protected async _getRawContent(block: IStorageBlock): Promise<RawContentT> {
    throw new Error(
      `Storage type ${this.type} does not implement byte hydration for block ${block.id}.`
    )
  }
}

export abstract class WritableStorage<RawContentT> extends Storage<RawContentT> {
  abstract createRawContent(content: RawContentT): Promise<string>

  abstract updateRawContent(blockContent: string, content: RawContentT): Promise<boolean>

  abstract deleteRawContent(blockContent: string): Promise<boolean>
}
