import { Resolver, type ProjectionOptions } from '@inkcre/core'
import { markRaw } from 'vue'
import LexicalContent from './LexicalContent.vue'
import LexicalPreview from './LexicalPreview.vue'
import { lexicalSchema, lexicalType, type LexicalItem } from './schema'

export class LexicalResolver extends Resolver<string, LexicalItem> {
  static readonly type = lexicalType
  static readonly solvedContentRenderer = markRaw(LexicalContent)
  static readonly previewRenderer = markRaw(LexicalPreview)

  protected async _getSolvedContent(options: ProjectionOptions): Promise<LexicalItem> {
    return lexicalSchema.parse(JSON.parse(await this.getRawContent(options)))
  }

  async getText(options?: ProjectionOptions): Promise<string> {
    return (await this.getSolvedContent(options)).text
  }
}
