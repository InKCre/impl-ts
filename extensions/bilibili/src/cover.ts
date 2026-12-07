import {
  BrowserAccess,
  DBAPIClient,
  ImageResolver,
  type BrowserPage,
  type DatabaseTokenProvider,
} from '@inkcre/core'
import { BinaryStorageClient } from '@inkcre/web-collection/binary-storage'
import { resolverTypes, safeWebUrl, VideoSchema } from './schema.ts'

const coverRelation = 'extensions.bilibili.cover'
const maxCoverBytes = 4 * 1024 * 1024
const coverTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

export function coverAddress(value: string | undefined): string | null {
  const address = safeWebUrl(value)
  if (!address) return null
  const url = new URL(address)
  if (url.port || !/^i[0-2]\.hdslb\.com$/.test(url.hostname)) return null
  if (!/^\/bfs\/archive\/[\w.-]+(?:@[\w.-]+)?$/.test(url.pathname)) return null
  url.protocol = 'https:'
  url.hash = ''
  return url.href
}

export async function readCoverBytes(page: Pick<BrowserPage, 'goto'>, url: string) {
  const address = coverAddress(url)
  if (!address) throw new Error('这条记录没有可保存的 B 站封面地址。')
  // Read the navigation response in the authorized browser, independent of CDN CORS headers.
  const response = await page.goto(address, { timeout: 20_000, waitUntil: 'load' })
  if (!response || response.status() !== 200 || response.url() !== address)
    throw new Error('B 站封面无法读取，可能已失效。')
  const headers = response.headers()
  const mediaType = headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase()
  if (!mediaType || !coverTypes.has(mediaType)) throw new Error('B 站没有返回支持的封面图片。')
  if (Number(headers['content-length']) > maxCoverBytes) throw new Error('封面超过 4 MiB。')
  const bytes = await response.content()
  if (bytes.length === 0 || bytes.length > maxCoverBytes) throw new Error('封面为空或超过 4 MiB。')
  return bytes
}

export class CoverArchive {
  private readonly blocks: DBAPIClient<'blocks'>
  private readonly relations: DBAPIClient<'relations'>
  readonly storage: BinaryStorageClient

  constructor(url: string, token: DatabaseTokenProvider) {
    this.blocks = new DBAPIClient('blocks', undefined, 'inkcre', url, token)
    this.relations = new DBAPIClient('relations', undefined, 'inkcre', url, token)
    this.storage = new BinaryStorageClient(url, token)
  }

  async find(videoId: number): Promise<number | null> {
    const { data } = await this.relations
      .from()
      .select('to_')
      .eq('from_', videoId)
      .eq('content', coverRelation)
      .order('id')
      .limit(1)
      .throwOnError()
    return data[0]?.to_ ?? null
  }

  async save(videoId: number, targetId: number, provider: string): Promise<number> {
    const saved = await this.find(videoId)
    if (saved !== null) return saved
    const { data } = await this.blocks
      .from()
      .select('content')
      .eq('id', videoId)
      .eq('resolver', resolverTypes.video)
      .is('storage', null)
      .single()
      .throwOnError()
    const url = coverAddress(VideoSchema.parse(JSON.parse(data.content)).cover_url)
    if (!url) throw new Error('这条记录没有可保存的 B 站封面地址。')
    const { id, storage } = await this.storage.openWriteTarget(targetId)
    const bytes = await BrowserAccess.withPage(
      { provider, target: { kind: 'new' }, signal: AbortSignal.timeout(30_000) },
      (page) => readCoverBytes(page, url)
    )
    // The download can overlap another save. Reuse a cover published in the meantime.
    const existing = await this.find(videoId)
    if (existing !== null) return existing
    const pointer = await storage.createRawContent(bytes)
    const created = await this.blocks
      .insert({ resolver: ImageResolver.type, storage: id, content: pointer })
      .select('id')
      .single()
    if (created.error) {
      // An unknown result can already have published the pointer. Delete only on a known rejection.
      if (created.status >= 400 && created.status < 500 && created.status !== 408)
        await storage.deleteRawContent(pointer).catch(() => undefined)
      throw new Error('封面图片块写入失败，请重新打开视频核对后重试。')
    }
    const coverId = created.data.id
    try {
      await this.relations
        .insert({ from_: videoId, to_: coverId, content: coverRelation })
        .throwOnError()
    } catch {
      // Keep the independent image if link admission is unknown; retries first check the graph.
      const linked = await this.find(videoId).catch(() => null)
      if (linked === null) throw new Error(`封面图片已保存为 #${coverId}，但无法确认与视频的关联。`)
      return linked
    }
    return coverId
  }
}
