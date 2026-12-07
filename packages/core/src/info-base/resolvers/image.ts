import { ActualContentHandle, type ByteSolvedContent } from './actual-content'
import { Resolver } from './base'
import { type ProjectionOptions, UnsupportedResolverCapability } from './contracts'

export interface ImageSolvedContent extends ByteSolvedContent {
  format: string | null
  width: number | null
  height: number | null
  frame_count: number | null
}

export class ImageResolver extends Resolver<Uint8Array, ImageSolvedContent> {
  static override readonly type = 'core.image.v1'
  private readonly actualContent = new ActualContentHandle()

  protected override async _getSolvedContent(
    options: ProjectionOptions
  ): Promise<ImageSolvedContent> {
    const rawContent = await this.getRawContent(options)
    return {
      ...this.actualContent.replace(rawContent),
      format: null,
      width: null,
      height: null,
      frame_count: null,
    }
  }

  async getText(_options: ProjectionOptions = {}): Promise<never> {
    throw new UnsupportedResolverCapability(ImageResolver.type, 'text')
  }

  override async dispose(): Promise<void> {
    this.actualContent.dispose()
  }
}
