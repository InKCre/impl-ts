import { Resolver } from './base'
import type { ProjectionOptions } from './contracts'
import { decodeUnicode } from './decode'

abstract class UnicodeResolver extends Resolver<string | Uint8Array, string> {
  protected override async _getSolvedContent(options: ProjectionOptions) {
    return decodeUnicode(await this.getRawContent(options), this.resolverId)
  }

  getText(options: ProjectionOptions = {}) {
    return this.getSolvedContent(options)
  }
}

export class TextResolver extends UnicodeResolver {
  static override readonly type = 'core.text.v1'
}

/** Preserve source here. GFM rendering belongs to readers. */
export class MarkdownResolver extends UnicodeResolver {
  static override readonly type = 'core.markdown.v1'
}
