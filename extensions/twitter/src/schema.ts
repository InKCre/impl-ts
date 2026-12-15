import { z } from 'zod'

function strictObject<T extends z.ZodRawShape>(shape: T) {
  return z.strictObject(shape)
}

const count = z.number().int().nonnegative()

export const IdSchema = z.string().regex(/^[1-9]\d*$/)
export type Id = z.infer<typeof IdSchema>

export const InstantSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
export type Instant = z.infer<typeof InstantSchema>

export const RangeSchema = z
  .tuple([count, count])
  .refine(([start, end]) => end >= start, 'range end before start')
export type Range = z.infer<typeof RangeSchema>

export const RectSchema = z.tuple([count, count, count, count])
export type Rect = z.infer<typeof RectSchema>

export const EntitySchema = z.discriminatedUnion('type', [
  strictObject({ type: z.literal('url'), range: RangeSchema, expanded: z.string() }),
  strictObject({ type: z.literal('mention'), range: RangeSchema, userId: IdSchema }),
  strictObject({ type: z.literal('hashtag'), range: RangeSchema }),
  strictObject({
    type: z.literal('cashtag'),
    range: RangeSchema,
    name: z.string().optional(),
    ticker: z.string().optional(),
  }),
  strictObject({ type: z.literal('timestamp'), range: RangeSchema }),
])
export type Entity = z.infer<typeof EntitySchema>

export const TextStyleSchema = strictObject({
  range: RangeSchema,
  styles: z.array(z.string()).min(1),
})
export type TextStyle = z.infer<typeof TextStyleSchema>

export const RichTextSchema = strictObject({
  text: z.string(),
  visible: RangeSchema.optional(),
  entities: z.array(EntitySchema).min(1).optional(),
  styles: z.array(TextStyleSchema).min(1).optional(),
})
export type RichText = z.infer<typeof RichTextSchema>

export const UserCountsSchema = strictObject({
  followers: count.optional(),
  following: count.optional(),
  posts: count.optional(),
  mediaPosts: count.optional(),
  likes: count.optional(),
})
export type UserCounts = z.infer<typeof UserCountsSchema>

export const UserCountsObservedAtSchema = strictObject({
  followers: z.iso.datetime().optional(),
  following: z.iso.datetime().optional(),
  posts: z.iso.datetime().optional(),
  mediaPosts: z.iso.datetime().optional(),
  likes: z.iso.datetime().optional(),
})
export type UserCountsObservedAt = z.infer<typeof UserCountsObservedAtSchema>

export const AffiliationSchema = strictObject({
  name: z.string(),
  url: z.string().optional(),
  badgeUrl: z.string().optional(),
  kind: z.string().optional(),
  ownerId: IdSchema.optional(),
})
export type Affiliation = z.infer<typeof AffiliationSchema>

export const UserSchema = strictObject({
  id: IdSchema,
  handle: z.string(),
  name: z.string(),
  createdAt: InstantSchema.optional(),
  avatarUrl: z.string().optional(),
  avatarShape: z.string().optional(),
  bannerUrl: z.string().optional(),
  bio: RichTextSchema.optional(),
  location: z.string().optional(),
  website: z.string().optional(),
  pinnedPostIds: z.array(IdSchema).min(1).optional(),
  protected: z.boolean().optional(),
  sensitive: z.boolean().optional(),
  interstitial: z.string().optional(),
  withheldIn: z.array(z.string()).min(1).optional(),
  verified: strictObject({
    blue: z.boolean().optional(),
    type: z.string().optional(),
  }).optional(),
  affiliation: AffiliationSchema.optional(),
  parody: z.string().optional(),
  professional: strictObject({
    type: z.string().optional(),
    categories: z.array(z.string()).min(1).optional(),
  }).optional(),
  counts: UserCountsSchema.optional(),
  countsObservedAt: UserCountsObservedAtSchema.optional(),
})
export type User = z.infer<typeof UserSchema>

export const VideoVariantSchema = strictObject({
  url: z.string(),
  type: z.string(),
  bitrate: count.optional(),
})
export type VideoVariant = z.infer<typeof VideoVariantSchema>

export const MediaSchema = strictObject({
  id: IdSchema,
  type: z.enum(['photo', 'video', 'gif']),
  url: z.string(),
  width: count.optional(),
  height: count.optional(),
  alt: z.string().optional(),
  crops: z.array(RectSchema).min(1).optional(),
  faces: z.array(RectSchema).min(1).optional(),
  tags: z
    .array(strictObject({ userId: IdSchema, handle: z.string().optional() }))
    .min(1)
    .optional(),
  video: strictObject({
    durationMs: count.optional(),
    variants: z.array(VideoVariantSchema).min(1),
  }).optional(),
  sourcePostId: IdSchema.optional(),
  sourceUserId: IdSchema.optional(),
  sensitive: z.array(z.string()).min(1).optional(),
  unavailable: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  link: z.string().optional(),
})
export type Media = z.infer<typeof MediaSchema>

export const PollSchema = strictObject({
  choices: z.array(strictObject({ label: z.string(), count: count.optional() })).min(2),
  endsAt: InstantSchema.optional(),
  final: z.boolean().optional(),
  updatedAt: InstantSchema.optional(),
})
export type Poll = z.infer<typeof PollSchema>

export const CardSchema = strictObject({
  type: z.string(),
  url: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  domain: z.string().optional(),
  image: strictObject({
    url: z.string(),
    width: count.optional(),
    height: count.optional(),
    alt: z.string().optional(),
  }).optional(),
  siteUserId: IdSchema.optional(),
  creatorUserId: IdSchema.optional(),
  player: strictObject({
    url: z.string(),
    width: count.optional(),
    height: count.optional(),
  }).optional(),
  poll: PollSchema.optional(),
  extra: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
})
export type Card = z.infer<typeof CardSchema>

const ArticleSpanSchema = <T extends z.ZodType>(value: T) => z.tuple([count, count, value])

export const ArticleBlockSchema = strictObject({
  type: z.string(),
  text: z.string(),
  styles: z.array(ArticleSpanSchema(z.string())).min(1).optional(),
  entities: z.array(ArticleSpanSchema(count)).min(1).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})
export type ArticleBlock = z.infer<typeof ArticleBlockSchema>

export const ArticleSchema = strictObject({
  id: IdSchema,
  title: z.string(),
  preview: z.string().optional(),
  coverMediaId: IdSchema.optional(),
  publishedAt: InstantSchema.optional(),
  modifiedAt: InstantSchema.optional(),
  blocks: z.array(ArticleBlockSchema).min(1).optional(),
  entities: z
    .array(strictObject({ type: z.string(), data: z.record(z.string(), z.unknown()) }))
    .min(1)
    .optional(),
  mediaIds: z.array(IdSchema).min(1).optional(),
})
export type Article = z.infer<typeof ArticleSchema>

export const PlaceSchema = strictObject({
  id: z.string(),
  name: z.string().optional(),
  fullName: z.string().optional(),
  country: z.string().optional(),
  countryCode: z.string().optional(),
  type: z.string().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
})
export type Place = z.infer<typeof PlaceSchema>

export const TombstoneSchema = z.string().min(1)

export const PostCountsSchema = strictObject({
  replies: count.optional(),
  reposts: count.optional(),
  quotes: count.optional(),
  likes: count.optional(),
  bookmarks: count.optional(),
  views: count.optional(),
})
export type PostCounts = z.infer<typeof PostCountsSchema>

export const PostCountsObservedAtSchema = strictObject({
  replies: z.iso.datetime().optional(),
  reposts: z.iso.datetime().optional(),
  quotes: z.iso.datetime().optional(),
  likes: z.iso.datetime().optional(),
  bookmarks: z.iso.datetime().optional(),
  views: z.iso.datetime().optional(),
})
export type PostCountsObservedAt = z.infer<typeof PostCountsObservedAtSchema>

export const PostSchema = strictObject({
  id: IdSchema,
  authorId: IdSchema,
  createdAt: InstantSchema,
  repostOf: IdSchema.optional(),
  conversationId: IdSchema.optional(),
  replyTo: strictObject({
    postId: IdSchema,
    userId: IdSchema.optional(),
    handle: z.string().optional(),
    tombstone: TombstoneSchema.optional(),
  }).optional(),
  quote: strictObject({
    postId: IdSchema,
    url: z.string().optional(),
    tombstone: TombstoneSchema.optional(),
  }).optional(),
  text: RichTextSchema.optional(),
  lang: z.string().optional(),
  source: z.string().optional(),
  mediaIds: z.array(IdSchema).min(1).optional(),
  card: CardSchema.optional(),
  article: ArticleSchema.optional(),
  place: PlaceSchema.optional(),
  counts: PostCountsSchema.optional(),
  countsObservedAt: PostCountsObservedAtSchema.optional(),
  editIds: z.array(IdSchema).min(2).optional(),
  communityNote: strictObject({
    id: IdSchema.optional(),
    title: z.string().optional(),
    text: RichTextSchema,
    lang: z.string().optional(),
    url: z.string().optional(),
  }).optional(),
  sensitive: z.boolean().optional(),
  contentWarning: strictObject({
    title: z.string(),
    text: z.string().optional(),
  }).optional(),
  community: strictObject({
    id: IdSchema,
    name: z.string().optional(),
  }).optional(),
  replyPolicy: z.string().optional(),
  paidPromotion: z.boolean().optional(),
  aiGenerated: strictObject({
    media: z.boolean(),
    source: z.string(),
  }).optional(),
})
export type Post = z.infer<typeof PostSchema>

export const TweetSchema = z.object({
  id: z.number(),
  user_id: z.string().nullable().optional(),
  conversation_id: z.number().nullable().optional(),
  quote: z.number().nullable().optional(),
  text: z.string(),
  attachments: z.array(z.string()).optional(),
  links: z.array(z.string()).optional(),
})
export type Tweet = z.infer<typeof TweetSchema>
export const RELATION_ATTACHMENT_PHOTO = 'attachment:photo'
export const RELATION_ATTACHMENT_VIDEO = 'attachment:video'
export const RELATION_ENTITIES_URL = 'entities:url'

const REFERENCE_SCHEMA = 'extensions.twitter.reference.v1'
const ReferenceBaseSchema = { schema: z.literal(REFERENCE_SCHEMA) }
export const PostReferenceSchema = z.discriminatedUnion('type', [
  strictObject({ ...ReferenceBaseSchema, type: z.literal('author') }),
  strictObject({
    ...ReferenceBaseSchema,
    type: z.literal('media'),
    position: count,
  }),
  strictObject({ ...ReferenceBaseSchema, type: z.literal('reply') }),
  strictObject({ ...ReferenceBaseSchema, type: z.literal('quote') }),
  strictObject({ ...ReferenceBaseSchema, type: z.literal('repost') }),
])
export type PostReference = z.infer<typeof PostReferenceSchema>

export const PostRecordSchema = z.union([strictObject({ id: IdSchema }), PostSchema])
export const UserRecordSchema = z.union([strictObject({ id: IdSchema }), UserSchema])
export const MediaRecordSchema = z.union([strictObject({ id: IdSchema }), MediaSchema])
export type PostRecord = z.infer<typeof PostRecordSchema>
export type UserRecord = z.infer<typeof UserRecordSchema>
export type MediaRecord = z.infer<typeof MediaRecordSchema>
