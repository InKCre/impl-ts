export class ReadingLimitError extends Error {}

export function formatFileSize(bytes: number, locale: string): string {
  const [size, unit] =
    bytes >= 1_000_000
      ? [bytes / 1_000_000, 'megabyte']
      : bytes >= 1_000
        ? [bytes / 1_000, 'kilobyte']
        : [bytes, 'byte']
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: 1,
  }).format(size)
}

export function textEncoding(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return 'utf-8'
}

export function readFileText(bytes: Uint8Array, limit = 128 * 1024) {
  const encoding = textEncoding(bytes)
  const truncated = bytes.length > limit
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(0, limit), {
      stream: truncated,
    })
    if (/\p{Cc}/u.test(text.replace(/[\t\n\r\f]/g, ''))) return null
    return { text, truncated, encoding }
  } catch {
    return null
  }
}
