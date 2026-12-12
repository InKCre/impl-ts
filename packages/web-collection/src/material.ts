import {
  APIError,
  DBAPIClient,
  type WritableStorage,
  type DatabaseTokenProvider,
} from '@inkcre/core'
import { BinaryStorageClient } from './binary-storage'
import {
  WEB_RECORD_RESOLVER,
  WEB_MATERIAL_RESOLVER,
  decodeBytes,
  encodeBytes,
  validateSubmission,
  PART_RELATION as PART,
  CONTENT_RESOLVERS,
  selectMaterialParts,
  partRole,
  partFormat,
  type MaterialFormat,
  type SubmitMaterial,
  type MaterialReceipt,
  type MaterialRead,
  type SourceRecord,
} from './index'

const NOTE = 'extensions.web-collection.note'
const MATERIAL = 'extensions.web-collection.material'
type Root = {
  key: string
  request_id: string
  mode: SubmitMaterial['mode']
  source: SourceRecord
  material?: SubmitMaterial['material']
}

function checked<T>(
  response: { data: T; error: null } | { error: { message: string; code?: string }; status: number }
): T {
  if (response.error)
    throw new APIError(
      [response.error.code, response.error.message].filter(Boolean).join(': '),
      response.status,
      response.error
    )
  return response.data
}

function legacyRole(use: 'original' | 'body', format: MaterialFormat) {
  if (use === 'original' ? format === 'html' : format === 'text' || format === 'pdf') return format
  throw new Error('旧固定材料只能按原格式补全，请保留待办并检查载荷。')
}

export class WebMaterialClient {
  readonly blocks: DBAPIClient<'blocks'>
  readonly relations: DBAPIClient<'relations'>
  private readonly binaryStorage: BinaryStorageClient

  constructor(url: string, token: DatabaseTokenProvider) {
    this.blocks = new DBAPIClient('blocks', undefined, 'inkcre', url, token)
    this.relations = new DBAPIClient('relations', undefined, 'inkcre', url, token)
    this.binaryStorage = new BinaryStorageClient(url, token)
  }

  async storage(id = -4): Promise<WritableStorage<Uint8Array>> {
    return this.binaryStorage.openStorage(id)
  }

  private async key(command: SubmitMaterial): Promise<string> {
    if (command.mode === 'fixed') return command.request_id
    const bytes = new TextEncoder().encode(
      JSON.stringify([command.source.scope, command.source.key])
    )
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  private async findRoot(command: SubmitMaterial, key: string) {
    const resolver = command.mode === 'record' ? WEB_RECORD_RESOLVER : WEB_MATERIAL_RESOLVER
    const result = await this.blocks
      .from()
      .select()
      .eq('resolver', resolver)
      .like('content', `%"key":"${key}"%`)
    return checked(result).find((row) => {
      const root = JSON.parse(row.content) as Root
      return (
        root.mode === command.mode &&
        root.key === key &&
        root.source.scope === command.source.scope &&
        root.source.key === command.source.key
      )
    })
  }

  private async related(root: number, content: string) {
    const result = await this.relations
      .from()
      .select('to_')
      .eq('from_', root)
      .eq('content', content)
    const links = checked(result)
    if (links.length > 1) throw new Error('材料关联有歧义，请保留待办并检查图。')
    const id = links[0]?.to_
    if (id == null) return null
    return checked(await this.blocks.from().select().eq('id', id).maybeSingle())
  }

  private async link(from: number, to: number, content: string) {
    const existing = await this.relations
      .from()
      .select('id')
      .eq('from_', from)
      .eq('to_', to)
      .eq('content', content)
      .limit(1)
    if (checked(existing).length) return
    checked(await this.relations.insert({ from_: from, to_: to, content }))
  }

  async hasMaterial(recordId: number): Promise<boolean> {
    const result = await this.relations
      .from()
      .select('id')
      .eq('from_', recordId)
      .eq('content', MATERIAL)
      .not('to_', 'is', null)
      .limit(1)
    return checked(result).length > 0
  }

  private async parts(id: number) {
    return checked(
      await this.relations
        .from()
        .select()
        .eq('from_', id)
        .like('content', PART + '%')
    )
  }

  async submit(value: SubmitMaterial): Promise<MaterialReceipt> {
    const command = validateSubmission(value)
    const key = await this.key(command)
    const root: Root = {
      key,
      request_id: command.request_id,
      mode: command.mode,
      source: command.source,
      material: command.material,
    }
    let row = await this.findRoot(command, key)
    if (!row) {
      const created = await this.blocks
        .insert({
          resolver: command.mode === 'record' ? WEB_RECORD_RESOLVER : WEB_MATERIAL_RESOLVER,
          storage: null,
          content: JSON.stringify(root),
        })
        .select()
        .single()
      row = checked(created)
    }
    const linked = await this.parts(row.id)
    const selected = selectMaterialParts(linked)
    const legacyFixed =
      command.mode === 'fixed' &&
      linked.some((relation) =>
        ['html', 'text', 'pdf'].includes(relation.content.slice(PART.length))
      )
    const partIds: Record<string, number> = {}
    for (const part of command.parts ?? []) {
      const use = partRole(part)
      const format = partFormat(part)
      const previous = selected[use]
      let existing = null
      if (previous) {
        existing = await this.related(row.id, previous.content)
        if (!existing) throw new Error('材料部件已移除，请保留待办并检查图。')
        if (command.mode !== 'current') {
          partIds[previous.content.slice(PART.length)] = existing.id
          continue
        }
      }
      const role = legacyFixed ? legacyRole(use, format) : use
      const relation = PART + role
      const bytes = decodeBytes(part.base64)
      const storage =
        format === 'pdf'
          ? (await this.binaryStorage.openWriteTarget(command.storage_id ?? -4)).storage
          : null
      const content = storage
        ? await storage.createRawContent(bytes)
        : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (previous && previous.content !== relation) {
        checked(await this.relations.update({ content: relation }).eq('id', previous.id))
      }
      const values = { content, storage: storage?.id ?? null, resolver: CONTENT_RESOLVERS[format] }
      const saved = existing
        ? await this.blocks.update(values).eq('id', existing.id).select().single()
        : await this.blocks.insert(values).select().single()
      const { id } = checked(saved)
      partIds[role] = id
      if (!previous) await this.link(row.id, id, relation)
    }
    if (command.note && !(await this.related(row.id, NOTE))) {
      const saved = await this.blocks
        .insert({
          storage: null,
          resolver: 'core.text.v1',
          content: command.note,
        })
        .select()
        .single()
      await this.link(row.id, checked(saved).id, NOTE)
    }
    if (command.mode === 'fixed') {
      const recordCommand: SubmitMaterial = {
        mode: 'record',
        request_id: command.request_id,
        source: command.source,
      }
      const record = await this.findRoot(recordCommand, await this.key(recordCommand))
      if (record) await this.link(record.id, row.id, MATERIAL)
    } else {
      checked(await this.blocks.update({ content: JSON.stringify(root) }).eq('id', row.id))
    }
    return {
      request_id: command.request_id,
      root_id: row.id,
      source_id: row.id,
      mode: command.mode,
      part_ids: partIds,
      committed_at: new Date().toISOString(),
    }
  }

  async read(blockId: number): Promise<MaterialRead> {
    let row = checked(await this.blocks.from().select().eq('id', blockId).single())
    if (![WEB_MATERIAL_RESOLVER, WEB_RECORD_RESOLVER].includes(row.resolver)) {
      const parent = await this.relations
        .from()
        .select('from_')
        .eq('to_', blockId)
        .like('content', PART + '%')
      const parents = checked(parent)
      const id = parents[0]?.from_
      if (parents.length !== 1 || id == null) throw new Error('未找到明确的网页材料。')
      row = checked(await this.blocks.from().select().eq('id', id).single())
    }
    const root = JSON.parse(row.content) as Root
    const result: MaterialRead = {
      root_id: row.id,
      requested_id: blockId,
      mode: root.mode,
      source: root.source,
      material: root.material,
      part_ids: {},
      parts: [],
      notes: [],
    }
    const linked = await this.parts(row.id)
    const selected = selectMaterialParts(linked)
    for (const relation of Object.values(selected)) {
      const role = relation.content.slice(PART.length)
      const part = await this.related(row.id, relation.content)
      if (!part) throw new Error('材料正文不存在。')
      const format = (Object.keys(CONTENT_RESOLVERS) as MaterialFormat[]).find(
        (value) => CONTENT_RESOLVERS[value] === part.resolver
      )
      if (!format) throw new Error(`不支持的材料正文格式：${part.resolver}`)
      const bytes =
        part.storage === null
          ? new TextEncoder().encode(part.content)
          : await (await this.storage(part.storage)).getRawContent(part)
      result.part_ids[role] = part.id
      result.parts.push({
        id: part.id,
        role: partRole({ role }),
        format,
        base64: encodeBytes(bytes),
      })
    }
    const note = await this.related(row.id, NOTE)
    if (note) result.notes.push({ id: note.id, text: note.content })
    return result
  }
}
