import { z } from 'zod'
import { Z } from 'zod-class'
import { DBAPIClient } from '../base/db-api'
import { makeNumberProp, makeObjectProp } from '../utils/vue-props'
import { decodeBlockFileContent, type BlockFileMetadata } from './file-content'
import { Storage, type StorageRef } from './storages/base'

export type BlockRef = number
export const makeBlockProp = (value?: Block) => makeObjectProp(value)
export const makeBlockRefProp = (value?: BlockRef) => makeNumberProp(value)
export const BlockRefZ = z.number()

export type HydratedBlockContent = string | Uint8Array
export type HydrationOptions = {
  refresh?: boolean
}

// Keep hydrated bytes out of graph writes and serialized models.
const hydrated = new WeakMap<Block, { storage: StorageRef; content: string; bytes: Uint8Array }>()

export class Block extends Z.class({
  id: BlockRefZ,
  created_at: z.coerce
    .date()
    .optional()
    .default(() => new Date()),
  updated_at: z.coerce
    .date()
    .optional()
    .default(() => new Date()),
  storage: z.number().nullable(),
  resolver: z.string(),
  content: z.string(),
}) {
  static dbApi: DBAPIClient<'blocks', Block> = new DBAPIClient<'blocks', Block>('blocks', Block)

  static async get(id: BlockRef): Promise<Block> {
    const block = await this.find(id)
    if (!block) throw new Error(`Block ${id} does not exist`)
    return block
  }

  static async find(id: BlockRef): Promise<Block | null> {
    const row = (await this.dbApi.from().select().eq('id', id).maybeSingle().throwOnError()).data
    return row ? Block.parse(row) : null
  }

  static async getAll(): Promise<Block[]> {
    return (await this.dbApi.from().select().throwOnError()).data.map((item) => Block.parse(item))
  }

  static async getMany(ids: Iterable<BlockRef>): Promise<Block[]> {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) return []
    const { data } = await this.dbApi.from().select().in('id', uniqueIds).throwOnError()
    return data.map((item) => Block.parse(item))
  }

  static async getRandom(): Promise<Block | null> {
    const row = await this.randomRow('*')
    return row ? Block.parse(row) : null
  }

  static async getRandomId(): Promise<BlockRef | null> {
    const row = await this.randomRow('id')
    return row ? BlockRefZ.parse(row.id) : null
  }

  static async count(ids?: BlockRef[]): Promise<number | null> {
    let query = this.dbApi.from().select('id', { count: 'exact', head: true })
    if (ids) query = query.in('id', ids)
    return (await query.throwOnError()).count
  }

  private static async randomRow(columns: '*' | 'id') {
    const count = await this.count()
    if (!count) return null
    const offset = Math.floor(Math.random() * count)
    const { data } = await this.dbApi
      .from()
      .select(columns)
      .order('id', { ascending: true })
      .range(offset, offset)
      .maybeSingle()
      .throwOnError()
    return data
  }

  static async getRecent(limit: number = 10): Promise<Block[]> {
    const { data } = await this.dbApi
      .from()
      .select()
      .order('updated_at', { ascending: false })
      .limit(limit)
      .throwOnError()
    return data.map((item) => Block.parse(item))
  }

  get fileMetadata(): BlockFileMetadata | undefined {
    return decodeBlockFileContent(this)?.fileMetadata
  }

  public async update(): Promise<Block> {
    return Block.dbApi.first(await Block.dbApi.upsert(this).select().throwOnError())
  }

  public async getHydratedContent(options: HydrationOptions = {}): Promise<HydratedBlockContent> {
    if (this.storage === null) {
      hydrated.delete(this)
      return this.content
    }
    const previous = hydrated.get(this)
    if (!options.refresh && previous?.storage === this.storage && previous.content === this.content)
      return previous.bytes

    const { storage, content } = this
    const handler = await Storage.get<Uint8Array>(storage)
    const bytes = await handler.getRawContent(this)
    if (!(bytes instanceof Uint8Array))
      throw new TypeError(`Storage ${handler.type} must return Uint8Array content.`)
    hydrated.set(this, { storage, content, bytes })
    return bytes
  }
}

export class BlockForm extends Z.class({
  ...Block.shape,
  id: z.undefined().optional(),
}) {
  public async create() {
    return Block.dbApi.first(await Block.dbApi.insert(this).select().throwOnError())
  }
}
