import { Resolver, type ExtensionModule } from '@inkcre/core'
import { EnclosureResolver, FeedItemResolver, FeedResolver } from './resolver'

const resolvers = [FeedResolver, FeedItemResolver, EnclosureResolver]

const extension: ExtensionModule = {
  async initialize() {
    for (const resolver of resolvers) Resolver.register(resolver.type, resolver)
  },
  async dispose() {
    for (const resolver of resolvers) Resolver.unregister(resolver.type, resolver)
  },
}

export default extension
