import { SourceResolver } from '../../source/resolver'
import { Resolver } from './base'
import {
  ImageResolver,
  AudioResolver,
  VideoResolver,
  PdfResolver,
  EpubResolver,
  ZipResolver,
  FileResolver,
} from './bytes'
import { HtmlResolver } from './html'
import { TextResolver, MarkdownResolver } from './text'

export {
  Resolver,
  type ResolverContentState,
  type RecallTarget,
  type SolvedContentRendererProps,
} from './base'
export * from './bytes'
export * from './contracts'
export { ResolverCache } from './cache'
export { HtmlResolver, type HtmlRawContent } from './html'
export { TextResolver, MarkdownResolver } from './text'

export function registerCoreResolvers(): void {
  for (const resolverClass of [
    TextResolver,
    MarkdownResolver,
    HtmlResolver,
    ImageResolver,
    AudioResolver,
    VideoResolver,
    PdfResolver,
    EpubResolver,
    ZipResolver,
    FileResolver,
    SourceResolver,
  ]) {
    Resolver.register(resolverClass.type, resolverClass)
  }
}
