import { z } from 'zod'
import { MaterialMetadataSchema, SourceRecordSchema, type SubmitMaterial } from './schema'

export const CAPTURE = 'extensions.web-collection.capture.'
const CaptureSchema = z.object({
  key: z.string(),
  request_id: z.uuid(),
  mode: z.enum(['fixed', 'current', 'record']),
  source: SourceRecordSchema,
  material: MaterialMetadataSchema.optional(),
})
export type Capture = z.infer<typeof CaptureSchema>

export function parseCapture(content: string): Capture {
  return CaptureSchema.parse(JSON.parse(content.slice(CAPTURE.length)))
}

export function linkPrefix(mode: SubmitMaterial['mode'], key: string) {
  return `<a data-inkcre-web="${mode}:${key}"`
}

function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function sourceLink({ mode, key, source, material }: Capture) {
  const { title, url } = source.metadata
  const href = typeof url === 'string' && url ? url : material?.url
  if (!href || !/^https?:\/\//.test(href) || !URL.canParse(href))
    throw new Error('来源链接需要 HTTP(S) 地址。')
  const label = (typeof title === 'string' && title) || material?.title || href
  // Native records can exist before (or without) any capture. The service worker
  // has no document, so keep the one attribute we read back in a fixed position.
  const record = mode === 'record' ? ` data-source="${escape(JSON.stringify(source))}"` : ''
  return `${linkPrefix(mode, key)}${record} href="${escape(href)}">${escape(label)}</a>`
}

export function sourceRecord(content: string) {
  const encoded = /^<a data-inkcre-web="record:[0-9a-f]{64}" data-source="([^"]+)"/.exec(
    content
  )?.[1]
  if (!encoded) return null
  return SourceRecordSchema.parse(
    JSON.parse(
      encoded
        .replaceAll('&gt;', '>')
        .replaceAll('&lt;', '<')
        .replaceAll('&quot;', '"')
        .replaceAll('&amp;', '&')
    )
  )
}
