import { z } from 'zod'

export const rssTypes = {
  feed: 'extensions.rss.feed.v1',
  item: 'extensions.rss.feed_item.v1',
  enclosure: 'extensions.rss.enclosure.v1',
} as const

const optionalText = z.string().nullish().default(null)
const family = z.enum(['rss', 'atom'])

export const feedSchema = z.object({
  source_instance_id: z.number().int(),
  family,
  configured_url: z.string(),
  source_native_id: optionalText,
  declared_self_url: optionalText,
  title: optionalText,
  home_url: optionalText,
  description: optionalText,
  language: optionalText,
  authored_updated_at: optionalText,
})

export const itemSchema = z.object({
  source_native_id: optionalText,
  source_native_id_kind: z.enum(['rss_guid', 'atom_id']).nullish().default(null),
  alternate_url: optionalText,
  title: optionalText,
  summary: optionalText,
  authored_content: optionalText,
  authored_content_type: optionalText,
  authored_published_at: optionalText,
  authored_updated_at: optionalText,
  authors: z
    .array(z.object({ name: optionalText, email: optionalText, url: optionalText }))
    .default([]),
  categories: z.array(z.string()).default([]),
})

export const enclosureSchema = z.object({
  family,
  url: z.string(),
  declared_media_type: optionalText,
  declared_length: z.number().int().nonnegative().nullish().default(null),
  title: optionalText,
})

export type Feed = z.infer<typeof feedSchema>
export type FeedItem = z.infer<typeof itemSchema>
export type Enclosure = z.infer<typeof enclosureSchema>

export type RssContent =
  | { kind: 'feed'; root: Feed; excerpt: string | null }
  | { kind: 'item'; root: FeedItem; excerpt: string | null }
  | { kind: 'enclosure'; root: Enclosure }
