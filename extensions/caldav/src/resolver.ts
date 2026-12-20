import { markRaw } from 'vue'
import { Block, Resolver, Storage, WritableStorage, type ProjectionOptions } from '@inkcre/core'
import {
  calendarLexicalText,
  contentTitle,
  parseCollection,
  parseResource,
  type DAVContent,
} from './content'
import {
  composeGraph,
  graphContentSchema,
  propertyLinkSchema,
  propertyPrefix,
  resourceUid,
  type GraphProperty,
} from './graph-content'
import DAVContentView from './DAVContent.vue'
import DAVPreview from './DAVPreview.vue'

abstract class ResourceResolver extends Resolver<string, DAVContent> {
  protected abstract readonly kind: 'calendar' | 'contact'
  static readonly previewRenderer = markRaw(DAVPreview)
  static readonly solvedContentRenderer = markRaw(DAVContentView)

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    if (options.context === 'lexical' && this.kind === 'calendar') {
      const raw = await this.getRawContent(options)
      try {
        return calendarLexicalText(graphContentSchema.parse(JSON.parse(raw)).remainder)
      } catch {
        return null
      }
    }
    const content = await this.getSolvedContent(options)
    return content.kind === 'invalid' ? null : content.text
  }
  protected async _getSolvedContent(options: ProjectionOptions): Promise<DAVContent> {
    const { href, remainder } = graphContentSchema.parse(
      JSON.parse(await this.getRawContent(options))
    )
    const relations = (
      await this.getRelations({ includeIn: false, refresh: options.refresh })
    ).filter((relation) => relation.content.startsWith(propertyPrefix))
    const blocks = new Map(
      (await Block.getMany(relations.map((relation) => relation.to_))).map((block) => [
        block.id,
        block,
      ])
    )
    const properties: GraphProperty[] = []
    for (const relation of relations) {
      const block = blocks.get(relation.to_)
      if (!block) throw new Error('DAV property target is missing.')
      const link = propertyLinkSchema.parse(
        JSON.parse(relation.content.slice(propertyPrefix.length))
      )
      let value: string | Uint8Array
      if (block.resolver === CalendarResolver.type || block.resolver === ContactResolver.type) {
        value = resourceUid(graphContentSchema.parse(JSON.parse(block.content)).remainder)
      } else if (block.storage === null) {
        if (block.resolver !== 'core.text.v1') {
          throw new Error('DAV inline property requires a text Block.')
        }
        value = block.content
      } else {
        const storage = await Storage.get(block.storage)
        if (!(storage instanceof WritableStorage)) {
          throw new Error('DAV embedded property requires writable storage.')
        }
        const bytes = await storage.getRawContent(block)
        if (!(bytes instanceof Uint8Array)) throw new Error('DAV embedded property requires bytes.')
        value = bytes
      }
      properties.push({ id: block.id, link, value })
    }
    const text = composeGraph(remainder, properties)
    const content = parseResource({ href, text }, this.kind)
    if (content.kind === 'invalid') throw new Error('The DAV graph cannot be rendered.')
    content.links = properties.map(({ id, link, value }) => ({
      id,
      name: link.name.toLowerCase(),
      label: link.params.TYPE?.join(' · ') ?? '',
      value: typeof value === 'string' ? value : '',
    }))
    return content
  }
}

export class CalendarResolver extends ResourceResolver {
  static readonly type = 'extensions.caldav.calendar.v2'
  protected readonly kind = 'calendar'
}

export class ContactResolver extends ResourceResolver {
  static readonly type = 'extensions.caldav.contact.v2'
  protected readonly kind = 'contact'
}

export class CollectionResolver extends Resolver<string, DAVContent> {
  static readonly type = 'extensions.caldav.collection.v2'
  static readonly previewRenderer = markRaw(DAVPreview)
  static readonly solvedContentRenderer = markRaw(DAVContentView)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<DAVContent> {
    const content = parseCollection(await this.getRawContent(options))
    if (content.kind !== 'collection') return content
    const relations = await this.getRelations({ includeIn: false, refresh: options.refresh })
    const blocks = await Block.getMany(
      relations.filter((relation) => relation.content === 'member').map((relation) => relation.to_)
    )
    content.members = blocks.map((block) => {
      const { href, remainder: text } = graphContentSchema.parse(JSON.parse(block.content))
      const kind = block.resolver === ContactResolver.type ? 'contact' : 'calendar'
      return { id: block.id, title: contentTitle(parseResource({ href, text }, kind)) }
    })
    return content
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    const content = parseCollection(await this.getRawContent(options))
    return content.kind === 'collection' ? content.title : null
  }
}
