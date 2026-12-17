import { z } from 'zod'

export const MATERIAL_BYTE_LIMIT = 32 * 1024 * 1024
export const MATERIAL_WIRE_LIMIT = 48 * 1024 * 1024

export const SourceRecordSchema = z
  .object({
    scope: z.string().min(1).max(512),
    key: z.string().min(1).max(2048),
    metadata: z.record(z.string(), z.unknown()),
  })
  .strict()
export const CONTENT_RESOLVERS = {
  text: 'core.text.v1',
  html: 'core.html.v1',
  markdown: 'core.markdown.v1',
  pdf: 'core.pdf.v1',
} as const
export type MaterialFormat = keyof typeof CONTENT_RESOLVERS
const MaterialPartSchema = z.strictObject({
  role: z.enum(['original', 'body']),
  format: z.enum(['text', 'html', 'markdown', 'pdf']),
  base64: z.string().min(1),
})
export const MaterialPartsSchema = z
  .array(MaterialPartSchema)
  .min(1)
  .max(2)
  .refine((parts) => parts.some((part) => part.role === 'body'), '材料需要唯一可用正文')
  .refine(
    (parts) => new Set(parts.map((part) => part.role)).size === parts.length,
    '正文类型不能重复'
  )

export const MaterialMetadataSchema = z
  .object({
    captured_at: z.iso.datetime(),
    url: z.url().refine((value) => /^https?:\/\//.test(value), '只支持 HTTP(S) 网页'),
    method: z.string().min(1).max(128),
    title: z.string(),
    coverage: z.array(z.string()),
  })
  .catchall(z.unknown())
const submission = {
  request_id: z.uuid(),
  source: SourceRecordSchema,
  storage_id: z.number().int().optional(),
  note: z.string().optional(),
}
const captured = {
  ...submission,
  material: MaterialMetadataSchema,
  parts: MaterialPartsSchema,
}
const absent = z.undefined({ error: '来源记录不能携带正文' }).optional()
export const SubmitMaterialSchema = z.discriminatedUnion('mode', [
  z.strictObject({ ...submission, mode: z.literal('record'), material: absent, parts: absent }),
  z.strictObject({ ...captured, mode: z.literal('fixed') }),
  z.strictObject({
    ...captured,
    mode: z.literal('current'),
    note: z.literal('', { error: '附注请另存为主动材料' }).optional(),
  }),
])
export type SubmitMaterial = z.infer<typeof SubmitMaterialSchema>
export type SourceRecord = z.infer<typeof SourceRecordSchema>
export type MaterialMetadata = z.infer<typeof MaterialMetadataSchema>
export type MaterialPart = z.infer<typeof MaterialPartSchema>

export const MaterialReceiptSchema = z.object({
  request_id: z.uuid(),
  root_id: z.number().int(),
  source_id: z.number().int().optional(),
  mode: z.enum(['record', 'fixed', 'current']),
  part_ids: z.record(z.string(), z.number().int()),
  committed_at: z.string(),
})
export type MaterialReceipt = z.infer<typeof MaterialReceiptSchema>

export type MaterialRead = Pick<SubmitMaterial, 'mode' | 'source' | 'material'> & {
  root_id: number
  requested_id: number
  part_ids: Partial<Record<MaterialPart['role'], number>>
  parts: (MaterialPart & { id: number })[]
  notes: { id: number; text: string }[]
}

export function encodeBytes(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}
export function decodeBytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}
export function contentPart(
  role: MaterialPart['role'],
  format: Exclude<MaterialFormat, 'pdf'>,
  content: string
): MaterialPart {
  return { role, format, base64: encodeBytes(new TextEncoder().encode(content)) }
}

export function validateSubmission(value: unknown): SubmitMaterial {
  const command = SubmitMaterialSchema.parse(value)
  const total =
    command.parts?.reduce((sum, part) => sum + decodeBytes(part.base64).byteLength, 0) ?? 0
  if (
    total > MATERIAL_BYTE_LIMIT ||
    new TextEncoder().encode(JSON.stringify(command)).byteLength > MATERIAL_WIRE_LIMIT
  )
    throw new Error('材料超过 32 MiB 正文 / 48 MiB 请求上限，请仅保存链接或缩小选区。')
  return command
}
