import { z } from 'zod'
import { Z } from 'zod-class'
import { DBAPIClient } from '../base/db-api'
import { BlockRefZ, type BlockRef } from './block'
import { makeNumberProp, makeObjectProp } from '../utils/vue-props'

export type RelationRef = number
export const makeRelationProp = (value?: Relation) => makeObjectProp(value)
export const makeRelationRefProp = (value?: RelationRef) => makeNumberProp(value)
export const RelationRefZ = z.number()

export class Relation extends Z.class({
  id: RelationRefZ,
  updated_at: z.coerce
    .date()
    .optional()
    .default(() => new Date()),
  from_: BlockRefZ,
  to_: BlockRefZ,
  content: z.string(),
}) {
  static dbApi: DBAPIClient<'relations', Relation> = new DBAPIClient<'relations', Relation>(
    'relations',
    Relation
  )

  static async get(id: RelationRef): Promise<Relation> {
    const relation = await this.find(id)
    if (!relation) throw new Error(`Relation ${id} does not exist`)
    return relation
  }

  static async find(id: RelationRef): Promise<Relation | null> {
    const { data } = await this.dbApi.from().select().eq('id', id).maybeSingle().throwOnError()
    return data ? Relation.parse(data) : null
  }

  static async getAll(): Promise<Relation[]> {
    const { data } = await this.dbApi.from().select().throwOnError()
    return data.map((item) => Relation.parse(item))
  }

  static async getEndpointPage(options: {
    blockIds: Iterable<BlockRef>
    endpoint: 'from_' | 'to_'
    contents?: Iterable<string>
    cursor?: RelationRef
    limit: number
  }): Promise<Relation[]> {
    const blockIds = [...new Set(options.blockIds)]
    if (blockIds.length === 0 || options.limit <= 0) return []
    let query = this.dbApi
      .from()
      .select()
      .in(options.endpoint, blockIds)
      .order('id', { ascending: false })
      .limit(options.limit)
    const contents = [...new Set(options.contents)]
    if (contents.length > 0) query = query.in('content', contents)
    if (options.cursor !== undefined) query = query.lt('id', options.cursor)
    const { data } = await query.throwOnError()
    return data.map((item) => Relation.parse(item))
  }

  /**
   * Get all relations for a block (where block is from_ or to_).
   * @param blockId - The block ID to find relations for
   */
  static async getByBlock(blockId: BlockRef): Promise<Relation[]> {
    const { data } = await this.forBlock(blockId).throwOnError()
    return data.map((item) => Relation.parse(item))
  }

  /**
   * Get relations by content pattern (e.g., "attachment:photo").
   * @param blockId - The block ID to find relations for
   * @param pattern - The content pattern to match (prefix match)
   */
  static async getByPattern(blockId: BlockRef, pattern: string): Promise<Relation[]> {
    const { data } = await this.forBlock(blockId).like('content', `${pattern}%`).throwOnError()
    return data.map((item) => Relation.parse(item))
  }

  private static forBlock(blockId: BlockRef) {
    return this.dbApi.from().select().or(`from_.eq.${blockId},to_.eq.${blockId}`)
  }

  public async update(): Promise<Relation> {
    return Relation.dbApi.first(await Relation.dbApi.upsert(this).select().throwOnError())
  }
}

export class RelationForm extends Z.class({
  ...Relation.shape,
  id: z.undefined(),
}) {
  public async create() {
    return Relation.dbApi.first(await Relation.dbApi.insert(this).select().throwOnError())
  }
}
