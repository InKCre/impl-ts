import { Resolver } from './base'
import type { ProjectionOptions } from './contracts'
import { decodeUnicode } from './decode'

export class TextResolver extends Resolver<string | Uint8Array, string> {
  static override readonly type = 'core.text.v1'

  protected override async _getSolvedContent(options: ProjectionOptions): Promise<string> {
    return decodeUnicode(await this.getRawContent(options), TextResolver.type)
  }

  async getText(options: ProjectionOptions = {}): Promise<string> {
    return this.getSolvedContent(options)
  }
}
