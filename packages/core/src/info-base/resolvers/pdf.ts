import { ActualContentHandle, type ByteSolvedContent } from './actual-content'
import { Resolver } from './base'
import { type ProjectionOptions, UnsupportedResolverCapability } from './contracts'

export interface PdfSolvedContent extends ByteSolvedContent {
  pdf_version: string | null
  page_count: number | null
  is_encrypted: boolean | null
  title: string | null
  author: string | null
}

export class PdfResolver extends Resolver<Uint8Array, PdfSolvedContent> {
  static override readonly type = 'core.pdf.v1'
  private readonly actualContent = new ActualContentHandle()

  protected override async _getSolvedContent(
    options: ProjectionOptions
  ): Promise<PdfSolvedContent> {
    const rawContent = await this.getRawContent(options)
    return {
      ...this.actualContent.replace(rawContent, 'application/pdf'),
      pdf_version: null,
      page_count: null,
      is_encrypted: null,
      title: null,
      author: null,
    }
  }

  async getText(_options: ProjectionOptions = {}): Promise<never> {
    throw new UnsupportedResolverCapability(PdfResolver.type, 'text')
  }

  override async dispose(): Promise<void> {
    this.actualContent.dispose()
  }
}
