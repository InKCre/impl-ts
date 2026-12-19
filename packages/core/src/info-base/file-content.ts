import { z } from 'zod'

const BlockFileMetadataZ = z.strictObject({
  filename: z.string().nullish(),
  media_type: z.string().nullish(),
  size: z.number().int().nonnegative().nullish(),
  created_at: z.iso.datetime({ offset: true, local: true }).nullish(),
  origin: z.string().nullish(),
})

export type BlockFileMetadata = z.infer<typeof BlockFileMetadataZ>

const BlockFileContentZ = z.strictObject({
  pointer: z.string(),
  file_metadata: z.record(z.string(), z.unknown()),
})

type BlockContent = { storage: number | null; content: string }

/** Recognize the wrapper only on stored blocks. Metadata validity does not affect the pointer. */
export function decodeBlockFileContent(block: BlockContent) {
  if (block.storage === null || !block.content.trimStart().startsWith('{')) return undefined
  let content: unknown
  try {
    content = JSON.parse(block.content)
  } catch {
    return undefined
  }
  const envelope = BlockFileContentZ.safeParse(content)
  if (!envelope.success) return undefined
  return {
    pointer: envelope.data.pointer,
    fileMetadata: BlockFileMetadataZ.safeParse(envelope.data.file_metadata).data,
  }
}

/** Take the opaque driver pointer from a stored block, including legacy rows. */
export function getBlockStoragePointer(block: BlockContent): string {
  return decodeBlockFileContent(block)?.pointer ?? block.content
}

/** Serialize the content field for a stored block. Omit metadata fields without a value. */
export function encodeBlockFileContent(pointer: string, fileMetadata?: BlockFileMetadata): string {
  if (fileMetadata === undefined) return pointer
  const fields = Object.entries(BlockFileMetadataZ.parse(fileMetadata))
  const metadata = Object.fromEntries(fields.filter(([, value]) => value != null))
  return Object.keys(metadata).length
    ? JSON.stringify({ pointer, file_metadata: metadata })
    : pointer
}
