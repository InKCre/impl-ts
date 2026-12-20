import { Resolver } from './base'
import { type ProjectionOptions, UnsupportedResolverCapability } from './contracts'

export interface ByteSolvedContent {
  content: Uint8Array
  byte_size: number
  detected_media_type: string | null
  objectUrl: string
}

// Browser readers share the bytes and URL lifetime. Format metadata stays unknown until decoded.
abstract class ByteResolver<Metadata extends object> extends Resolver<
  Uint8Array,
  ByteSolvedContent & Metadata
> {
  protected abstract readonly metadata: Metadata
  protected readonly mediaType?: string
  private objectUrl?: string

  protected override async _getSolvedContent(options: ProjectionOptions) {
    const content = await this.getRawContent(options)
    this.revoke()
    const blob = new Blob([content as BlobPart], { type: this.mediaType })
    this.objectUrl = URL.createObjectURL(blob)
    return {
      content,
      byte_size: content.byteLength,
      detected_media_type: null,
      objectUrl: this.objectUrl,
      ...this.metadata,
    }
  }

  async getText(_options: ProjectionOptions = {}): Promise<never> {
    throw new UnsupportedResolverCapability(this.resolverId, 'text')
  }

  private revoke() {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = undefined
  }

  override async dispose() {
    this.revoke()
  }
}

type ImageMetadata = {
  format: string | null
  width: number | null
  height: number | null
  frame_count: number | null
}
export type ImageSolvedContent = ByteSolvedContent & ImageMetadata
export class ImageResolver extends ByteResolver<ImageMetadata> {
  static override readonly type = 'core.image.v1'
  protected readonly metadata = { format: null, width: null, height: null, frame_count: null }
}

// Only image and video previews display the bytes. Other cards show the file size.
abstract class FileSizeResolver<Metadata extends object> extends ByteResolver<Metadata> {
  override async getPreviewContent(): Promise<Pick<ByteSolvedContent, 'byte_size'>> {
    return { byte_size: this.block.fileMetadata?.size ?? (await this.getRawContent()).byteLength }
  }
}

type AudioMetadata = {
  container: string | null
  codec: string | null
  duration_ms: number | null
  channels: number | null
  sample_rate_hz: number | null
  bitrate_bps: number | null
}
export type AudioSolvedContent = ByteSolvedContent & AudioMetadata
export class AudioResolver extends FileSizeResolver<AudioMetadata> {
  static override readonly type = 'core.audio.v1'
  protected readonly metadata = {
    container: null,
    codec: null,
    duration_ms: null,
    channels: null,
    sample_rate_hz: null,
    bitrate_bps: null,
  }
}

type VideoMetadata = {
  container: string | null
  video_codec: string | null
  duration_ms: number | null
  width: number | null
  height: number | null
  frame_rate: number | null
}
export type VideoSolvedContent = ByteSolvedContent & VideoMetadata
export class VideoResolver extends ByteResolver<VideoMetadata> {
  static override readonly type = 'core.video.v1'
  protected readonly metadata = {
    container: null,
    video_codec: null,
    duration_ms: null,
    width: null,
    height: null,
    frame_rate: null,
  }
}

type PdfMetadata = {
  pdf_version: string | null
  page_count: number | null
  is_encrypted: boolean | null
  title: string | null
  author: string | null
}
export type PdfSolvedContent = ByteSolvedContent & PdfMetadata
export class PdfResolver extends FileSizeResolver<PdfMetadata> {
  static override readonly type = 'core.pdf.v1'
  protected override readonly mediaType = 'application/pdf'
  protected readonly metadata = {
    pdf_version: null,
    page_count: null,
    is_encrypted: null,
    title: null,
    author: null,
  }
}

type EpubMetadata = {
  epub_version: string | null
  title: string | null
  creators: string[] | null
  languages: string[] | null
  modified_at: Date | null
  manifest_count: number | null
  spine_count: number | null
  has_navigation: boolean | null
}
export type EpubSolvedContent = ByteSolvedContent & EpubMetadata
export class EpubResolver extends FileSizeResolver<EpubMetadata> {
  static override readonly type = 'core.epub.v1'
  protected override readonly mediaType = 'application/epub+zip'
  protected readonly metadata = {
    epub_version: null,
    title: null,
    creators: null,
    languages: null,
    modified_at: null,
    manifest_count: null,
    spine_count: null,
    has_navigation: null,
  }
}

type ZipMetadata = {
  member_count: number | null
  total_compressed_bytes: number | null
  total_uncompressed_bytes: number | null
  compression_methods: number[] | null
  encrypted_member_count: number | null
}
export type ZipSolvedContent = ByteSolvedContent & ZipMetadata
export class ZipResolver extends FileSizeResolver<ZipMetadata> {
  static override readonly type = 'core.zip.v1'
  protected override readonly mediaType = 'application/zip'
  protected readonly metadata = {
    member_count: null,
    total_compressed_bytes: null,
    total_uncompressed_bytes: null,
    compression_methods: null,
    encrypted_member_count: null,
  }
}

export type FileSolvedContent = ByteSolvedContent
export class FileResolver extends FileSizeResolver<object> {
  static override readonly type = 'core.file.v1'
  protected readonly metadata = {}
}
