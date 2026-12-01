import {
  ArticleSchema,
  CardSchema,
  EntitySchema,
  IdSchema,
  InstantSchema,
  MediaSchema,
  PostSchema,
  RangeSchema,
  TextStyleSchema,
  UserSchema,
  type Article,
  type Card,
  type Entity,
  type Media,
  type Post,
  type RichText,
  type User,
} from './schema.ts'

type Fields = Record<string, unknown>

export type BookmarkExportIssue = {
  row: number
  kind: 'bookmark' | 'context' | 'author' | 'media'
  reason: 'invalid' | 'missing' | 'unavailable'
}

export type BookmarkExport = {
  rowCount: number
  bookmarkIds: string[]
  posts: Post[]
  users: User[]
  media: Media[]
  issues: BookmarkExportIssue[]
}

function fields(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {}
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function id(value: unknown): string | undefined {
  return IdSchema.safeParse(value).data
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function instant(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  // Normalize the two exporter date forms before parsing across browsers.
  const providerDate = /^\w{3} (\w{3}) (\d{2}) (\d{2}:\d{2}:\d{2}) \+0000 (\d{4})$/.exec(value)
  const exportDate = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) \+00:00$/.exec(value)
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ]
  let normalized: string
  if (providerDate) {
    const [, month, day, time, year] = providerDate
    const index = months.indexOf(month!)
    if (index < 0) return undefined
    normalized = `${year}-${String(index + 1).padStart(2, '0')}-${day}T${time}Z`
  } else if (exportDate) {
    normalized = `${exportDate[1]}T${exportDate[2]}Z`
  } else {
    const iso = InstantSchema.safeParse(value).data
    if (!iso) return undefined
    normalized = iso
  }
  const time = new Date(normalized)
  if (!Number.isFinite(time.getTime())) return undefined
  const canonical = time.toISOString().replace(/\.000Z$/, 'Z')
  return canonical === normalized ? canonical : undefined
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    ? value
    : undefined
}

function tweet(value: unknown): Fields {
  const wrapper = fields(value)
  const node = wrapper.__typename === 'TweetWithVisibilityResults' ? fields(wrapper.tweet) : wrapper
  const nativeId = id(node.rest_id)
  const legacyId = fields(node.legacy).id_str
  if (!nativeId || (legacyId !== undefined && legacyId !== nativeId)) return {}
  if (node.__typename === 'Tweet') return node
  // Some v1.4.3 exports retain the Tweet fields but omit the discriminator.
  if (node.__typename === undefined && legacyId === nativeId) return node
  return {}
}

function richText(
  value: string,
  rawEntities: unknown,
  rawVisible?: unknown,
  rawStyles?: unknown
): RichText {
  const entitySets = fields(rawEntities)
  const entityKinds = [
    ['urls', 'url'],
    ['user_mentions', 'mention'],
    ['hashtags', 'hashtag'],
    ['symbols', 'cashtag'],
    ['timestamps', 'timestamp'],
  ] as const
  const entities: Entity[] = []
  for (const [field, type] of entityKinds) {
    for (const raw of items(entitySets[field])) {
      const item = fields(raw)
      const entity = EntitySchema.safeParse({
        type,
        range: item.indices,
        ...(type === 'url' ? { expanded: httpUrl(item.expanded_url) } : {}),
        ...(type === 'mention' ? { userId: item.id_str } : {}),
      }).data
      if (entity) entities.push(entity)
    }
  }
  const styles = items(rawStyles).flatMap((raw) => {
    const item = fields(raw)
    const style = TextStyleSchema.safeParse({
      range: [item.from_index, item.to_index],
      styles: item.richtext_types,
    }).data
    return style ? [style] : []
  })
  const visible = RangeSchema.safeParse(rawVisible).data
  // X provides decoded-text offsets alongside escaped text.
  const decoded = value.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, entity: string) => {
    const decodedEntities: Record<string, string> = {
      amp: '&',
      lt: '<',
      gt: '>',
      quot: '"',
      '#39': "'",
      apos: "'",
    }
    return decodedEntities[entity]!
  })
  return {
    text: decoded,
    ...(visible ? { visible } : {}),
    ...(entities.length ? { entities } : {}),
    ...(styles.length ? { styles } : {}),
  }
}

function readUser(raw: Fields, authorId: string, row: Fields): User | undefined {
  if (raw.rest_id !== undefined && raw.rest_id !== authorId) return undefined
  if (raw.__typename !== undefined && raw.__typename !== 'User') return undefined
  const core = fields(raw.core)
  const legacy = fields(raw.legacy)
  const profile = fields(raw.profile_bio)
  const bio = text(profile.description) ?? text(legacy.description)
  const bioEntities = fields(profile.entities ?? legacy.entities).description
  const pinnedPostIds = items(fields(raw.pinned_items).tweet_ids_str ?? legacy.pinned_tweet_ids_str)
    .map(id)
    .filter((value) => value !== undefined)
  const verified = boolean(raw.is_blue_verified)
  const verificationType = text(fields(raw.verification).verified_type)
  return UserSchema.safeParse({
    id: authorId,
    handle: text(core.screen_name) ?? text(legacy.screen_name) ?? text(row.screen_name),
    name: text(core.name) ?? text(legacy.name) ?? text(row.name),
    createdAt: instant(core.created_at ?? legacy.created_at),
    avatarUrl: httpUrl(
      fields(raw.avatar).image_url ?? legacy.profile_image_url_https ?? row.profile_image_url
    ),
    avatarShape: text(raw.profile_image_shape),
    bannerUrl: httpUrl(fields(raw.banner).image_url ?? legacy.profile_banner_url),
    bio: bio === undefined ? undefined : richText(bio, bioEntities),
    location: text(fields(raw.location).location ?? legacy.location),
    website: httpUrl(fields(raw.website).url ?? legacy.url),
    pinnedPostIds: pinnedPostIds.length ? pinnedPostIds : undefined,
    protected: boolean(fields(raw.privacy).protected ?? legacy.protected),
    sensitive: boolean(raw.possibly_sensitive),
    verified:
      verified !== undefined || verificationType !== undefined
        ? { blue: verified, type: verificationType }
        : undefined,
  }).data
}

function readMedia(raw: Fields): Media | undefined {
  const original = fields(raw.original_info)
  const additional = fields(raw.additional_media_info)
  const video = fields(raw.video_info)
  const variants = items(video.variants).flatMap((value) => {
    const variant = fields(value)
    const url = httpUrl(variant.url)
    const type = text(variant.content_type)
    return url && type ? [{ url, type, bitrate: count(variant.bitrate) }] : []
  })
  return MediaSchema.safeParse({
    id: raw.id_str,
    type: raw.type === 'animated_gif' ? 'gif' : raw.type,
    url: httpUrl(raw.media_url_https),
    width: count(original.width),
    height: count(original.height),
    alt: text(raw.ext_alt_text),
    sourcePostId: id(raw.source_status_id_str),
    sourceUserId: id(raw.source_user_id_str),
    unavailable: text(fields(raw.ext_media_availability).status),
    title: text(additional.title),
    description: text(additional.description),
    video: variants.length ? { durationMs: count(video.duration_millis), variants } : undefined,
  }).data
}

function readArticle(raw: Fields): { article?: Article; cover?: Media } {
  const node = fields(fields(fields(raw.article).article_results).result)
  if (node.rest_id === undefined) return {}
  const rawCover = fields(node.cover_media)
  const image = fields(rawCover.media_info)
  const cover = MediaSchema.safeParse({
    id: rawCover.media_id,
    type: 'photo',
    url: httpUrl(image.original_img_url),
    width: count(image.original_img_width),
    height: count(image.original_img_height),
  }).data
  const fromSeconds = (value: unknown) => {
    const seconds = count(value)
    return seconds !== undefined && seconds <= 253402300799
      ? new Date(1000 * seconds).toISOString().replace(/\.000Z$/, 'Z')
      : undefined
  }
  const article = ArticleSchema.safeParse({
    id: node.rest_id,
    title: node.title,
    preview: text(node.preview_text),
    coverMediaId: cover?.id ?? id(rawCover.media_id),
    publishedAt: fromSeconds(fields(node.metadata).first_published_at_secs),
    modifiedAt: fromSeconds(fields(node.lifecycle_state).modified_at_secs),
  }).data
  return { article, cover: article ? cover : undefined }
}

function readCard(raw: Fields): Card | undefined {
  const card = fields(fields(raw.card).legacy)
  const name = text(card.name)
  const url = httpUrl(card.url)
  if (!name || !url) return undefined
  const values = new Map<string, Fields>()
  for (const item of items(card.binding_values)) {
    const binding = fields(item)
    if (typeof binding.key === 'string') values.set(binding.key, fields(binding.value))
  }
  const cardText = (key: string) => text(values.get(key)?.string_value)
  const rawImage = fields(
    (values.get('summary_photo_image') ?? values.get('thumbnail_image'))?.image_value
  )
  const imageUrl = httpUrl(rawImage.url)
  return CardSchema.safeParse({
    type: name.split(':').at(-1),
    url,
    title: cardText('title'),
    description: cardText('description'),
    domain: cardText('domain'),
    image: imageUrl
      ? {
          url: imageUrl,
          width: count(rawImage.width),
          height: count(rawImage.height),
          alt: text(rawImage.alt),
        }
      : undefined,
    siteUserId: id(fields(values.get('site')?.user_value).id_str),
    creatorUserId: id(fields(values.get('creator')?.user_value).id_str),
  }).data
}

function readPost(
  raw: Fields,
  row: Fields,
  authorId: string | undefined,
  repostOf: string | undefined,
  quoteId: string | undefined,
  mediaIds: string[],
  article?: Article
): Post | undefined {
  const legacy = fields(raw.legacy)
  const nativeId = id(raw.rest_id)
  const createdAt = instant(legacy.created_at ?? row.created_at)
  if (repostOf) return PostSchema.safeParse({ id: nativeId, authorId, createdAt, repostOf }).data

  const note = fields(fields(fields(raw.note_tweet).note_tweet_results).result)
  const noteText = text(note.text)
  const legacyText = text(legacy.full_text) ?? text(row.full_text)
  const body =
    noteText !== undefined
      ? richText(noteText, note.entity_set, undefined, fields(note.richtext).richtext_tags)
      : legacyText === undefined
        ? undefined
        : richText(legacyText, legacy.entities, legacy.display_text_range)

  const replyId = id(legacy.in_reply_to_status_id_str)
  const conversationId = id(legacy.conversation_id_str)
  const editIds = items(fields(raw.edit_control).edit_tweet_ids)
    .map(id)
    .filter((value) => value !== undefined)
  const observedMs = count(fields(raw.twe_private_fields).updated_at)
  const views = text(fields(raw.views).count)
  const counters = {
    replies: count(legacy.reply_count),
    reposts: count(legacy.retweet_count),
    quotes: count(legacy.quote_count),
    likes: count(legacy.favorite_count),
    bookmarks: count(legacy.bookmark_count),
    views: views !== undefined && /^\d+$/.test(views) ? count(Number(views)) : undefined,
  }
  const observedAt =
    observedMs && observedMs <= 253402300799999 ? new Date(observedMs).toISOString() : undefined
  const countsObservedAt = Object.fromEntries(
    Object.entries(counters)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => [key, observedAt])
  )
  const hasCounts = observedAt && Object.keys(countsObservedAt).length > 0

  return PostSchema.safeParse({
    id: nativeId,
    authorId,
    createdAt,
    conversationId: conversationId === nativeId ? undefined : conversationId,
    replyTo: replyId
      ? {
          postId: replyId,
          userId: id(legacy.in_reply_to_user_id_str),
          handle: text(legacy.in_reply_to_screen_name),
        }
      : undefined,
    quote: quoteId
      ? {
          postId: quoteId,
          url: httpUrl(fields(legacy.quoted_status_permalink).expanded),
        }
      : undefined,
    text: body,
    lang: text(legacy.lang),
    mediaIds: mediaIds.length ? mediaIds : undefined,
    article,
    card: readCard(raw),
    counts: hasCounts ? counters : undefined,
    countsObservedAt: hasCounts ? countsObservedAt : undefined,
    editIds: editIds.length >= 2 ? editIds : undefined,
    sensitive: boolean(legacy.possibly_sensitive),
  }).data
}

/**
 * Parse the bare v1.4.3 array exported from Bookmarks with Include all metadata.
 * The caller supplies the source view because the export has no feed or owner identifier.
 */
export function parseBookmarkExport(input: string): BookmarkExport {
  let rows: unknown
  try {
    rows = JSON.parse(input) as unknown
  } catch {
    throw new Error('Choose a valid Bookmarks JSON file.')
  }
  if (!Array.isArray(rows)) throw new Error('Choose a Bookmarks JSON export with all metadata.')

  const bookmarkIds = new Set<string>()
  const primaryPosts: Post[] = []
  const contextPosts: Post[] = []
  const users: User[] = []
  const media: Media[] = []
  const issues: BookmarkExportIssue[] = []
  for (const [index, value] of rows.entries()) {
    const row = fields(value)
    const position = index + 1
    const primary = tweet(row.metadata)
    const primaryId = id(row.id)
    if (!primaryId || primary.rest_id !== primaryId || row.bookmarked !== true) {
      issues.push({
        row: position,
        kind: 'bookmark',
        reason: row.metadata === undefined ? 'missing' : 'invalid',
      })
      continue
    }

    const pending = [{ node: primary, selected: true }]
    while (pending.length) {
      const { node, selected } = pending.pop()!
      const primaryRow = selected ? row : {}
      const legacy = fields(node.legacy)
      const author = fields(fields(fields(node.core).user_results).result)
      const authorId = id(legacy.user_id_str) ?? id(author.rest_id) ?? id(primaryRow.user_id)
      const rawRepost = fields(legacy.retweeted_status_result).result
      const rawQuote = fields(node.quoted_status_result).result
      const repost = tweet(rawRepost)
      const quote = tweet(rawQuote)
      const repostId = id(legacy.retweeted_status_id_str) ?? id(repost.rest_id)
      const quoteId = id(legacy.quoted_status_id_str) ?? id(quote.rest_id)
      const attachments = items(
        fields(legacy.extended_entities).media ?? fields(legacy.entities).media
      )
      const postMedia = repostId
        ? []
        : attachments.flatMap((value) => {
            const item = readMedia(fields(value))
            if (item) return [item]
            issues.push({ row: position, kind: 'media', reason: 'invalid' })
            return []
          })
      const mediaIds = [...new Set(postMedia.map((item) => item.id))]
      const { article, cover } = repostId ? {} : readArticle(node)
      const post = readPost(node, primaryRow, authorId, repostId, quoteId, mediaIds, article)
      if (!post) {
        issues.push({ row: position, kind: selected ? 'bookmark' : 'context', reason: 'invalid' })
        continue
      }

      if (selected) {
        bookmarkIds.add(post.id)
        primaryPosts.push(post)
      } else {
        contextPosts.push(post)
      }
      media.push(...postMedia)
      if (cover) media.push(cover)
      const user = readUser(author, post.authorId, primaryRow)
      if (user) users.push(user)
      else issues.push({ row: position, kind: 'author', reason: 'invalid' })

      for (const [result, context, relatedId] of [
        [rawRepost, repost, repostId],
        [rawQuote, quote, quoteId],
      ] as const) {
        if (relatedId && context.rest_id === relatedId)
          pending.push({ node: context, selected: false })
        else if (result !== undefined || relatedId) {
          issues.push({
            row: position,
            kind: 'context',
            reason: result === undefined ? 'missing' : 'unavailable',
          })
        }
      }
    }
  }

  return {
    rowCount: rows.length,
    bookmarkIds: [...bookmarkIds],
    posts: [...contextPosts, ...primaryPosts],
    users,
    media,
    issues,
  }
}
