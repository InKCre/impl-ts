import { Resolver, type ProjectionOptions } from '@inkcre/core'
import { markRaw } from 'vue'
import RssContentView from './RssContent.vue'
import RssPreview from './RssPreview.vue'
import { itemBody, plainText, readingBody } from './presentation'
import { savedArticle } from './relations'
import { enclosureSchema, feedSchema, itemSchema, rssTypes, type RssContent } from './schema'

abstract class RssResolver extends Resolver<string, RssContent> {
  static readonly previewRenderer = markRaw(RssPreview)
  static readonly solvedContentRenderer = markRaw(RssContentView)
}

export class FeedResolver extends RssResolver {
  static readonly type = rssTypes.feed

  protected async _getSolvedContent(options: ProjectionOptions): Promise<RssContent> {
    const root = feedSchema.parse(JSON.parse(await this.getRawContent(options)))
    const excerpt = await plainText(readingBody(root.description), this.block.id)
    return { kind: 'feed', root, excerpt }
  }

  async getText(options?: ProjectionOptions): Promise<string | null> {
    const root = feedSchema.parse(JSON.parse(await this.getRawContent(options)))
    return [root.title, root.description].filter(Boolean).join('\n\n') || null
  }
}

export class FeedItemResolver extends RssResolver {
  static readonly type = rssTypes.item

  protected async _getSolvedContent(options: ProjectionOptions): Promise<RssContent> {
    const root = itemSchema.parse(JSON.parse(await this.getRawContent(options)))
    const excerpt = await plainText(readingBody(root.summary) ?? itemBody(root), this.block.id)
    return { kind: 'item', root, excerpt }
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    const root = itemSchema.parse(JSON.parse(await this.getRawContent(options)))
    const summary = await plainText(readingBody(root.summary), this.block.id)
    const authored = await plainText(
      readingBody(root.authored_content, root.authored_content_type),
      this.block.id
    )
    const saved =
      options.context === 'lexical'
        ? null
        : await savedArticle(
            await this.getRelations({ includeIn: false, refresh: options.refresh }),
            options
          )
    return [root.title, summary, saved ?? authored].filter(Boolean).join('\n\n') || null
  }
}

export class EnclosureResolver extends RssResolver {
  static readonly type = rssTypes.enclosure

  protected async _getSolvedContent(options: ProjectionOptions): Promise<RssContent> {
    const root = enclosureSchema.parse(JSON.parse(await this.getRawContent(options)))
    return { kind: 'enclosure', root }
  }

  async getText(options?: ProjectionOptions): Promise<string | null> {
    const root = enclosureSchema.parse(JSON.parse(await this.getRawContent(options)))
    return root.title
  }
}
