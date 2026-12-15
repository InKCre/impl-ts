import {
  APIError,
  DBAPIClient,
  type WritableStorage,
  type DatabaseTokenProvider,
  type RelationRow,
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
  type MaterialPart,
} from './index'
import {
  CAPTURE,
  linkPrefix,
  parseCapture,
  sourceLink,
  sourceRecord,
  type Capture,
} from './source-link'

const NOTE = 'extensions.web-collection.note'
const MATERIAL = 'extensions.web-collection.material'
const ORIGINAL = 'core.representation.original'
type Block = RelationRow<'blocks'>
type Edge = RelationRow<'relations'>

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

function unique(edges: Edge[]) {
  if (edges.length > 1) throw new Error('材料关联有歧义，请保留待办并检查图。')
  return edges[0]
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

  private async findSource(command: SubmitMaterial, key: string) {
    const link = await this.blocks
      .from()
      .select()
      .eq('resolver', CONTENT_RESOLVERS.html)
      .is('storage', null)
      .like('content', linkPrefix(command.mode, key) + '%')
      .maybeSingle()
    const source = checked(link)
    if (source) return source
    const resolver = command.mode === 'record' ? WEB_RECORD_RESOLVER : WEB_MATERIAL_RESOLVER
    const legacy = await this.blocks
      .from()
      .select()
      .eq('resolver', resolver)
      .like('content', `%"key":"${key}"%`)
    return checked(legacy).find((row) => {
      const root = JSON.parse(row.content) as Capture
      return (
        root.mode === command.mode &&
        root.key === key &&
        root.source.scope === command.source.scope &&
        root.source.key === command.source.key
      )
    })
  }

  private async block(id: number) {
    const result = await this.blocks.from().select().eq('id', id).single()
    return checked(result)
  }

  private async outgoing(from: number, pattern: string) {
    const result = await this.relations.from().select().eq('from_', from).like('content', pattern)
    return checked(result)
  }

  private async link(from_: number, to_: number, content: string) {
    checked(await this.relations.insert({ from_, to_, content }))
  }

  async hasMaterial(recordId: number): Promise<boolean> {
    const result = await this.relations
      .from()
      .select('to_')
      .eq('from_', recordId)
      .or(`content.eq.${MATERIAL},content.like.${CAPTURE}*`)
      .not('to_', 'is', null)
      .limit(1)
    return checked(result).length > 0
  }

  private async savePart(command: SubmitMaterial, part: MaterialPart, id?: number) {
    if (id !== undefined && command.mode === 'fixed') return id
    const format = partFormat(part)
    const bytes = decodeBytes(part.base64)
    const storage =
      format === 'pdf'
        ? (await this.binaryStorage.openWriteTarget(command.storage_id ?? -4)).storage
        : null
    const content = storage
      ? await storage.createRawContent(bytes)
      : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const values = { content, storage: storage?.id ?? null, resolver: CONTENT_RESOLVERS[format] }
    const saved =
      id === undefined
        ? await this.blocks.insert(values).select('id').single()
        : await this.blocks.update(values).eq('id', id).select('id').single()
    return checked(saved).id
  }

  private async saveNote(owner: number, note: string) {
    if (unique(await this.outgoing(owner, NOTE))) return
    const saved = await this.blocks
      .insert({ storage: null, resolver: CONTENT_RESOLVERS.text, content: note })
      .select('id')
      .single()
    await this.link(owner, checked(saved).id, NOTE)
  }

  async submit(value: SubmitMaterial): Promise<MaterialReceipt> {
    const command = validateSubmission(value)
    const key = await this.key(command)
    const { request_id, mode, source, material } = command
    const capture: Capture = { key, request_id, mode, source, material }
    let row = await this.findSource(command, key)
    const legacy = row?.resolver === WEB_MATERIAL_RESOLVER
    let record: Block | undefined
    if (mode === 'fixed' && (!row || legacy)) {
      const lookup: SubmitMaterial = { mode: 'record', request_id, source }
      record = await this.findSource(lookup, await this.key(lookup))
      row ??= record
    }
    if (!row) {
      const created = await this.blocks
        .insert({
          resolver: CONTENT_RESOLVERS.html,
          storage: null,
          content: sourceLink(capture),
        })
        .select()
        .single()
      row = checked(created)
    } else if (mode === 'record') {
      checked(
        await this.blocks
          .update({ resolver: CONTENT_RESOLVERS.html, content: sourceLink(capture) })
          .eq('id', row.id)
      )
    }

    const partIds = !command.parts
      ? {}
      : legacy
        ? await this.completeLegacy(row.id, command, capture, record?.id)
        : await this.saveCapture(row.id, command, capture)
    const rootId = partIds.body ?? partIds.text ?? partIds.pdf ?? row.id
    if (command.note) await this.saveNote(legacy ? row.id : rootId, command.note)
    return {
      request_id,
      root_id: rootId,
      source_id: row.id,
      mode,
      part_ids: partIds,
      committed_at: new Date().toISOString(),
    }
  }

  private async saveCapture(
    id: number,
    command: Exclude<SubmitMaterial, { mode: 'record' }>,
    capture: Capture
  ) {
    const { key, mode, source } = capture
    const previous = unique(await this.outgoing(id, CAPTURE + `{"key":"${key}"%`))
    if (previous) {
      const saved = parseCapture(previous.content)
      if (
        saved.mode !== mode ||
        saved.source.scope !== source.scope ||
        saved.source.key !== source.key ||
        previous.to_ === null
      )
        throw new Error('材料关联有歧义，请保留待办并检查图。')
    }
    const body = command.parts.find((part) => partRole(part) === 'body')!
    const original = command.parts.find((part) => partRole(part) === 'original')
    const existing = previous ? unique(await this.outgoing(previous.to_!, ORIGINAL)) : undefined
    const rootId = await this.savePart(command, body, previous?.to_ ?? undefined)
    const partIds: Record<string, number> = { body: rootId }
    const content = CAPTURE + JSON.stringify(capture)
    if (!previous) await this.link(id, rootId, content)
    if (original) {
      partIds.original = await this.savePart(command, original, existing?.to_ ?? undefined)
      if (!existing) await this.link(rootId, partIds.original, ORIGINAL)
    } else if (mode === 'current' && existing) {
      checked(await this.relations.from().delete().eq('id', existing.id))
    }
    if (previous && mode === 'current') {
      checked(await this.relations.update({ content }).eq('id', previous.id))
      checked(await this.blocks.update({ content: sourceLink(capture) }).eq('id', id))
    }

    return partIds
  }

  // Older outboxes may resume a partially written graph. Keep its existing IDs,
  // frozen metadata and role spellings, without creating any new legacy roots.
  private async completeLegacy(
    id: number,
    command: Exclude<SubmitMaterial, { mode: 'record' }>,
    capture: Capture,
    record?: number
  ) {
    const linked = await this.outgoing(id, PART + '%')
    const selected = selectMaterialParts(linked)
    const legacyFixed =
      command.mode === 'fixed' &&
      linked.some(({ content }) => ['html', 'text', 'pdf'].includes(content.slice(PART.length)))
    const ids: Record<string, number> = {}
    for (const part of command.parts) {
      const use = partRole(part)
      const previous = selected[use]
      const format = partFormat(part)
      const role = legacyFixed
        ? (previous?.content.slice(PART.length) ?? legacyRole(use, format))
        : use
      ids[role] = await this.savePart(command, part, previous?.to_ ?? undefined)
      if (!previous) await this.link(id, ids[role], PART + role)
      else if (previous.content !== PART + role)
        checked(await this.relations.update({ content: PART + role }).eq('id', previous.id))
    }
    if (command.mode === 'current')
      checked(await this.blocks.update({ content: JSON.stringify(capture) }).eq('id', id))
    if (
      record !== undefined &&
      !(await this.outgoing(record, MATERIAL)).some((edge) => edge.to_ === id)
    )
      await this.link(record, id, MATERIAL)
    return ids
  }

  private async locate(
    row: Block,
    parent = false
  ): Promise<{
    owner: Block
    root: Pick<Capture, 'source' | 'material' | 'mode'>
    body?: boolean
  }> {
    if ([WEB_MATERIAL_RESOLVER, WEB_RECORD_RESOLVER].includes(row.resolver))
      return { owner: row, root: JSON.parse(row.content) as Capture }
    if (row.resolver === CONTENT_RESOLVERS.html && row.storage === null) {
      const record = sourceRecord(row.content)
      if (record) return { owner: row, root: { mode: 'record', source: record } }
      if (row.content.startsWith('<a data-inkcre-web="')) {
        const edge = unique(await this.outgoing(row.id, CAPTURE + '%'))
        if (edge?.to_ != null)
          return { owner: await this.block(edge.to_), root: parseCapture(edge.content), body: true }
      }
    }
    const result = await this.relations
      .from()
      .select()
      .eq('to_', row.id)
      .or(`content.like.${CAPTURE}*,content.like.${PART}*,content.eq.${ORIGINAL}`)
    const edge = unique(checked(result))
    if (edge?.content.startsWith(CAPTURE))
      return { owner: row, root: parseCapture(edge.content), body: true }
    if (!parent && edge?.from_ != null) return this.locate(await this.block(edge.from_), true)
    throw new Error('未找到明确的网页材料。')
  }

  async read(blockId: number): Promise<MaterialRead> {
    const { owner, root, body } = await this.locate(await this.block(blockId))
    const result: MaterialRead = {
      root_id: owner.id,
      requested_id: blockId,
      mode: root.mode,
      source: root.source,
      material: root.material,
      part_ids: {},
      parts: [],
      notes: [],
    }
    const parts: [string, Block][] = []
    if (body) {
      parts.push(['body', owner])
      const original = unique(await this.outgoing(owner.id, ORIGINAL))
      if (original?.to_ != null) parts.push(['original', await this.block(original.to_)])
    } else if (root.mode !== 'record') {
      const selected = selectMaterialParts(await this.outgoing(owner.id, PART + '%'))
      for (const relation of Object.values(selected))
        parts.push([relation.content.slice(PART.length), await this.block(relation.to_!)])
    }
    for (const [role, part] of parts) {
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
    const note = unique(await this.outgoing(owner.id, NOTE))
    if (note?.to_ != null)
      result.notes.push({ id: note.to_, text: (await this.block(note.to_)).content })
    return result
  }
}
