import { Uint8ArrayReader, ZipReader, type Entry, type FileEntry } from '@zip.js/zip.js'
import { ReadingLimitError } from './file-content'

const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024
const MAX_ARCHIVE_ENTRIES = 10_000

export async function listArchive(bytes: Uint8Array, signal: AbortSignal): Promise<Entry[]> {
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw new ReadingLimitError()

  const reader = new ZipReader(new Uint8ArrayReader(bytes), { signal, useWebWorkers: false })
  const entries: Entry[] = []
  try {
    // A ZIP path is only displayed here. EPUB applies its own local path rules before reading.
    for await (const entry of reader.getEntriesGenerator({ filenameValidation: 'tolerant' })) {
      if (entries.length >= MAX_ARCHIVE_ENTRIES) throw new ReadingLimitError()
      entries.push(entry)
    }
  } finally {
    await reader.close()
  }
  return entries
}

export async function readArchiveEntry(
  entry: FileEntry,
  limit: number,
  signal: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.encrypted || entry.symlink) throw new Error('Unsupported ZIP entry')
  const size = entry.uncompressedSize
  if (!Number.isSafeInteger(size) || size < 0 || size > limit) throw new ReadingLimitError()

  const output = new Uint8Array(size)
  let offset = 0
  const sink = new WritableStream<Uint8Array>({
    write(chunk) {
      if (chunk.length > output.length - offset) throw new ReadingLimitError()
      output.set(chunk, offset)
      offset += chunk.length
    },
  })
  await entry.getData(sink, { checkCrc32: true, signal, strictness: 'strict' })
  if (offset !== size) throw new Error('Incomplete ZIP entry')
  return output
}
