import { Resolver, type ExtensionModule } from '@inkcre/core'
import { LegacyTelegramMessageResolver, TelegramAttachmentResolver } from './resolver'

const resolvers = [TelegramAttachmentResolver, LegacyTelegramMessageResolver]
const extension: ExtensionModule = {
  async initialize() {
    for (const resolver of resolvers) Resolver.register(resolver.type, resolver)
  },
  async dispose() {
    for (const resolver of resolvers) Resolver.unregister(resolver.type, resolver)
  },
}

export default extension
