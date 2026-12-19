import { Block, HtmlResolver } from '@inkcre/core'
import type { Enclosure, FeedItem } from './schema'

type ReadingBody = { content: string; format: 'html' | 'text' }

export function readingBody(
  value: string | null | undefined,
  mediaType?: string | null
): ReadingBody | null {
  if (!value?.trim()) return null
  const type = mediaType?.split(';', 1)[0]?.trim().toLowerCase()
  const html = type
    ? type === 'text/html' || type === 'application/xhtml+xml'
    : /^<(?:[a-z][a-z\d-]*(?:[\s/>])|!--)/i.test(value.trimStart())
  return { content: value, format: html ? 'html' : 'text' }
}

export async function plainText(body: ReadingBody | null, blockId: number): Promise<string | null> {
  if (!body || body.format === 'text') return body?.content.trim() ?? null
  const block = Block.parse({
    id: blockId,
    resolver: HtmlResolver.type,
    content: body.content,
    storage: null,
  })
  return (await new HtmlResolver(block).getText()) || null
}

export function itemBody(item: FeedItem) {
  return readingBody(item.authored_content, item.authored_content_type) ?? readingBody(item.summary)
}

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export function enclosureName(enclosure: Enclosure): string {
  if (enclosure.title) return enclosure.title
  const url = safeHttpUrl(enclosure.url)
  if (!url) return enclosure.url
  const name = new URL(url).pathname.split('/').filter(Boolean).at(-1)
  if (!name) return new URL(url).hostname
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export function displayDate(value: string, locale: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(locale, { dateStyle: 'medium' })
}
