import { Block, Relation, TextResolver, type ProjectionOptions, type Resolver } from '@inkcre/core'
import {
  enclosureSchema,
  feedSchema,
  itemSchema,
  rssTypes,
  type Enclosure,
  type FeedItem,
} from './schema'

const FEED = 'feed'
const ENCLOSURE = 'enclosure'
const FULL_TEXT = 'full_text'
const CONTENT = 'content'

function singleChild(relations: readonly Relation[], role: string): number | undefined {
  const ids = relations
    .filter((relation) => relation.content === role)
    .map((relation) => relation.to_)
  if (ids.length > 1) throw new Error('The RSS record has ambiguous saved relationships.')
  return ids[0]
}

export async function savedArticle(
  relations: readonly Relation[],
  options: ProjectionOptions = {}
): Promise<string | null> {
  const id = singleChild(relations, FULL_TEXT)
  if (id === undefined) return null
  const block = await Block.find(id)
  if (!block || block.resolver !== TextResolver.type)
    throw new Error('The saved RSS article is unavailable.')
  const content = await new TextResolver(block).getText(options)
  return content.trim() ? content : null
}

export type ItemLinks = {
  feed: { id: number; title: string } | null
  enclosures: { id: number; root: Enclosure }[]
}

export async function loadItemLinks(relations: readonly Relation[]): Promise<ItemLinks> {
  const feedId = singleChild(relations, FEED)
  const enclosures = new Set(
    relations.filter((relation) => relation.content === ENCLOSURE).map((relation) => relation.to_)
  )
  const ids = [...enclosures]
  if (feedId !== undefined) ids.push(feedId)
  const blocks = await Block.getMany(ids)
  const feed = blocks.find((block) => block.id === feedId && block.resolver === rssTypes.feed)
  const root = feed ? feedSchema.parse(JSON.parse(feed.content)) : null
  return {
    feed: feed && root ? { id: feed.id, title: root.title || root.configured_url } : null,
    enclosures: blocks.flatMap((block) =>
      enclosures.has(block.id) && block.resolver === rssTypes.enclosure
        ? [{ id: block.id, root: enclosureSchema.parse(JSON.parse(block.content)) }]
        : []
    ),
  }
}

export async function enclosureContent(
  resolver: Resolver,
  refresh = false
): Promise<number | null> {
  const relations = await resolver.getRelations({ includeIn: false, refresh })
  return singleChild(relations, CONTENT) ?? null
}

const FEED_PAGE_SIZE = 20

export async function loadFeedPage(id: number, cursor?: number) {
  const relations = await Relation.getEndpointPage({
    blockIds: [id],
    endpoint: 'to_',
    contents: [FEED],
    cursor,
    limit: FEED_PAGE_SIZE + 1,
  })
  const page = relations.slice(0, FEED_PAGE_SIZE)
  const blocks = new Map(
    (await Block.getMany(page.map((relation) => relation.from_))).map((block) => [block.id, block])
  )
  const items: { id: number; root: FeedItem }[] = []
  for (const relation of page) {
    const block = blocks.get(relation.from_)
    if (block?.resolver === rssTypes.item) {
      items.push({ id: block.id, root: itemSchema.parse(JSON.parse(block.content)) })
      blocks.delete(block.id)
    }
  }
  return { items, nextCursor: relations.length > FEED_PAGE_SIZE ? page.at(-1)?.id : undefined }
}
