import { markRaw } from 'vue'
import {
  Block,
  HtmlResolver,
  PeerManager,
  PeerProtocolResponseSchema,
  Resolver,
  TextResolver,
  type ProjectionOptions,
} from '@inkcre/core'
import TelegramAttachmentContent from './TelegramAttachmentContent.vue'
import TelegramMessageContent from './TelegramMessageContent.vue'
import TelegramPreview from './TelegramPreview.vue'
import {
  legacyMessageSchema,
  telegramAttachmentSchema,
  type LegacyTelegramMessage,
  type SolvedTelegramAttachment,
  type TelegramAttachment,
} from './schema'

export const TELEGRAM_ATTACHMENT_MATERIALIZE_CAPABILITY =
  'extensions.telegram.attachment.materialize.v1'

export class TelegramAttachmentResolver extends Resolver<string, SolvedTelegramAttachment> {
  static readonly type = 'extensions.telegram.attachment.v1'
  static readonly previewRenderer = markRaw(TelegramPreview)
  static readonly solvedContentRenderer = markRaw(TelegramAttachmentContent)

  private async getMetadata(options: ProjectionOptions): Promise<TelegramAttachment> {
    return telegramAttachmentSchema.parse(JSON.parse(await this.getRawContent(options)))
  }

  protected async _getSolvedContent(options: ProjectionOptions): Promise<SolvedTelegramAttachment> {
    const root = await this.getMetadata(options)
    const relations = await this.getRelations({ includeIn: false, refresh: options.refresh })
    const contentLinks = relations.filter((edge) => edge.content === 'content')
    if (contentLinks.length > 1)
      throw new Error('Telegram attachment has more than one content block.')
    const captionLink = relations.find((edge) => edge.content === 'caption')
    const block = captionLink ? await Block.find(captionLink.to_) : null
    let caption: SolvedTelegramAttachment['caption'] = null
    if (block?.resolver === HtmlResolver.type) {
      const resolver = new HtmlResolver(block)
      const body = await resolver.getSolvedContent(options)
      caption = { body, format: 'html', text: await resolver.getText() }
    } else if (block?.resolver === TextResolver.type) {
      const body = await new TextResolver(block).getSolvedContent(options)
      caption = { body, format: 'text', text: body }
    }
    return { root, contentId: contentLinks[0]?.to_ ?? null, caption }
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    const root = await this.getMetadata(options)
    return [root.filename, root.title, root.performer, root.mime_type, root.kind, root.emoji]
      .filter(Boolean)
      .join('\n')
  }

  async materializeAttachment(): Promise<number> {
    const response = PeerProtocolResponseSchema.parse(
      await PeerManager.delegate(TELEGRAM_ATTACHMENT_MATERIALIZE_CAPABILITY, {
        body: { block: this.block.id },
      })
    )
    if (response.status !== 200) {
      throw new Error(`Telegram attachment download returned HTTP ${response.status}.`)
    }
    return Block.parse(response.body).id
  }
}

export class LegacyTelegramMessageResolver extends Resolver<string, LegacyTelegramMessage> {
  static readonly type = 'extensions.telegram.message.v1'
  static readonly previewRenderer = markRaw(TelegramPreview)
  static readonly solvedContentRenderer = markRaw(TelegramMessageContent)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<LegacyTelegramMessage> {
    return legacyMessageSchema.parse(JSON.parse(await this.getRawContent(options)))
  }

  async getText(options: ProjectionOptions = {}): Promise<string | null> {
    const message = await this.getSolvedContent(options)
    return (
      [
        message.text || message.caption,
        message.has_media && message.media_type ? `[${message.media_type}]` : null,
      ]
        .filter(Boolean)
        .join('\n') || null
    )
  }
}
