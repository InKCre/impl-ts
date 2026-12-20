import { markRaw } from 'vue'
import {
  Block,
  Resolver,
  HttpStorage,
  ImageResolver,
  Storage,
  VideoResolver,
  WritableStorage,
  type ImageSolvedContent,
  type ProjectionOptions,
  type VideoSolvedContent,
} from '@inkcre/core'
import {
  MediaRecordSchema,
  parseStored,
  PostRecordSchema,
  PostReferenceSchema,
  UserRecordSchema,
  type MediaRecord,
  type Post,
  type PostRecord,
  type PostReference,
  type Media,
  type UserRecord,
} from './schema'
import ArchivePostContent from './components/contentTweet/archivePostContent.vue'
import ArchivePostPreview from './components/contentTweet/archivePostPreview.vue'
import ArchiveUserContent from './components/contentTweet/archiveUserContent.vue'
import ArchiveUserPreview from './components/contentTweet/archiveUserPreview.vue'
import ArchiveMediaContent from './components/contentTweet/archiveMediaContent.vue'
import ArchiveMediaPreview from './components/contentTweet/archiveMediaPreview.vue'

type ArchiveReference = {
  blockId: number
  reference: PostReference
  record: UserRecord | PostRecord | MediaRecord | null
}

export interface ArchivePostPreviewModel {
  post: PostRecord
  references: Omit<ArchiveReference, 'record'>[]
  author: UserRecord | null
}
export interface ArchivePostContentModel extends ArchivePostPreviewModel {
  references: ArchiveReference[]
}

export type ArchiveMediaContentModel = {
  media: MediaRecord
  content: ImageSolvedContent | VideoSolvedContent | null
}

function postIndexText(post: Post): string {
  return [
    post.text?.text,
    post.article?.title,
    post.article?.preview,
    ...(post.article?.blocks ?? []).map((block) => block.text),
    post.card?.title,
    post.card?.description,
    post.replyTo?.postId,
    post.replyTo?.handle,
    post.replyTo?.userId,
    post.replyTo?.tombstone,
    post.quote?.postId,
    post.quote?.url,
    post.quote?.tombstone,
    post.repostOf,
  ]
    .filter(Boolean)
    .join('\n')
}

export class ArchivePostResolver extends Resolver<string, ArchivePostContentModel> {
  static readonly type = 'extensions.twitter.tweet.v2'
  static readonly previewRenderer = markRaw(ArchivePostPreview)
  static readonly solvedContentRenderer = markRaw(ArchivePostContent)

  private async readPost(options: ProjectionOptions, view: 'preview' | 'full') {
    const post = PostRecordSchema.parse(JSON.parse(await this.getRawContent(options)))
    const authorId = 'authorId' in post ? post.authorId : null
    const relations = await this.getRelations({ includeIn: false, refresh: options.refresh })
    const references = relations.flatMap(({ content, to_ }) => {
      const reference = parseStored(content, PostReferenceSchema)
      return reference ? [{ blockId: to_, reference }] : []
    })
    const targets =
      view === 'full'
        ? references
        : references.filter(({ reference }) => reference.type === 'author' && authorId !== null)
    const blocks = await Block.getMany(targets.map((ref) => ref.blockId))
    const byId = new Map(blocks.map((block) => [block.id, block]))
    const resolved: ArchiveReference[] = []
    let author: UserRecord | null = null
    for (const { blockId, reference } of targets) {
      const block = byId.get(blockId)
      if (reference.type === 'author') {
        if (block?.resolver !== ArchiveUserResolver.type) continue
        const record = parseStored(block.content, UserRecordSchema)
        if (record?.id !== authorId) continue
        author ??= record
        resolved.push({ blockId, reference, record })
      } else {
        const record =
          reference.type === 'media'
            ? parseStored(block?.content, MediaRecordSchema)
            : parseStored(block?.content, PostRecordSchema)
        resolved.push({ blockId, reference, record })
      }
    }
    return {
      post,
      references,
      resolved,
      author: author ?? (authorId ? { id: authorId } : null),
    }
  }

  override async getPreviewContent(
    options: ProjectionOptions = {}
  ): Promise<ArchivePostPreviewModel> {
    const { post, author, references } = await this.readPost(options, 'preview')
    return { post, author, references }
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<ArchivePostContentModel> {
    const { post, author, resolved } = await this.readPost(options, 'full')
    return { post, author, references: resolved }
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    if (options.context === 'lexical') {
      const post = PostRecordSchema.parse(JSON.parse(await this.getRawContent(options)))
      const identity = [`https://x.com/i/status/${post.id}`, post.id]
      if ('authorId' in post) identity.push(`author: ${post.authorId}`, postIndexText(post))
      return identity.filter(Boolean).join('\n')
    }
    const content = await this.getPreviewContent(options)
    if (!('authorId' in content.post)) return null
    const author =
      content.author && 'handle' in content.author
        ? `${content.author.name} @${content.author.handle}`
        : `author: ${content.post.authorId}`
    return [author, postIndexText(content.post)].filter(Boolean).join('\n') || null
  }
}

export class ArchiveUserResolver extends Resolver<string, UserRecord> {
  static readonly type = 'extensions.twitter.user.v1'
  static readonly previewRenderer = markRaw(ArchiveUserPreview)
  static readonly solvedContentRenderer = markRaw(ArchiveUserContent)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<UserRecord> {
    return UserRecordSchema.parse(JSON.parse(await this.getRawContent(options)))
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    const user = await this.getSolvedContent(options)
    if (!('handle' in user)) return null
    return [user.name, user.handle, user.bio?.text, user.location, user.website]
      .filter(Boolean)
      .join('\n')
  }
}

export class ArchiveMediaResolver extends Resolver<string, MediaRecord> {
  static readonly type = 'extensions.twitter.media.v1'
  static readonly previewRenderer = markRaw(ArchiveMediaPreview)
  static readonly solvedContentRenderer = markRaw(ArchiveMediaContent)
  private objectUrl: string | null = null

  protected async _getSolvedContent(options: ProjectionOptions): Promise<MediaRecord> {
    return MediaRecordSchema.parse(JSON.parse(await this.getRawContent(options)))
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    const media = await this.getSolvedContent(options)
    if (!('type' in media)) return null
    return [media.alt, media.title, media.description, media.link, media.type]
      .filter(Boolean)
      .join('\n')
  }

  private async loadArchivedBytes(
    media: Media,
    options: ProjectionOptions
  ): Promise<Uint8Array | null> {
    const relations = await this.getRelations({
      includeIn: false,
      includeOut: true,
      refresh: options.refresh,
    })
    const blocks = await Block.getMany(
      relations.filter((relation) => relation.content === 'content').map((relation) => relation.to_)
    )
    const resolverType = media.type === 'photo' ? ImageResolver.type : VideoResolver.type
    for (const block of blocks) {
      if (block.resolver !== resolverType || block.storage === null) continue
      const storage = await Storage.get<Uint8Array>(block.storage)
      if (storage instanceof WritableStorage) return storage.getRawContent(block)
    }
    return null
  }

  async loadContent(options: ProjectionOptions = {}): Promise<ArchiveMediaContentModel> {
    const media = await this.getSolvedContent(options)
    if (!('type' in media)) return { media, content: null }
    const source = media.type === 'photo' ? media.url : bestVideoUrl(media)
    let bytes = await this.loadArchivedBytes(media, options)
    if (!bytes && source && !media.unavailable) {
      bytes = await new HttpStorage({ type: 'http', config: {} }).getRawContent({
        id: this.block.id,
        storage: null,
        content: source,
      })
    }
    if (!bytes) return { media, content: null }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
    const mediaType =
      media.type === 'photo' ? (source && imageMediaType(new URL(source))) || '' : 'video/mp4'
    this.objectUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mediaType }))
    const byteContent = {
      content: bytes,
      byte_size: bytes.byteLength,
      detected_media_type: null,
      objectUrl: this.objectUrl,
      width: media.width ?? null,
      height: media.height ?? null,
    }
    const content: ImageSolvedContent | VideoSolvedContent =
      media.type === 'photo'
        ? { ...byteContent, format: null, frame_count: null }
        : {
            ...byteContent,
            container: 'mp4',
            video_codec: null,
            duration_ms: media.video?.durationMs ?? null,
            frame_rate: null,
          }
    return { media, content }
  }

  async dispose(): Promise<void> {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl)
    this.objectUrl = null
  }
}

function bestVideoUrl(media: Media): string | null {
  const variants = [...(media.video?.variants ?? [])]
    .filter((variant) => variant.type === 'video/mp4' && variant.url.trim().length > 0)
    .sort((left, right) => (right.bitrate ?? -1) - (left.bitrate ?? -1))
  return variants[0]?.url ?? null
}

function imageMediaType(url: URL): string {
  const format = (
    url.searchParams.get('format') ??
    url.pathname.split('.').at(-1) ??
    ''
  ).toLowerCase()
  if (format === 'png') return 'image/png'
  if (format === 'webp') return 'image/webp'
  if (format === 'gif') return 'image/gif'
  return 'image/jpeg'
}
