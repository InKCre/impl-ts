import { Resolver, type ExtensionModule } from '@inkcre/core'
import MemosSetup from './MemosSetup.vue'
import { MemoAttachmentResolver, MemoResolver } from './resolver'

const resolvers = [MemoResolver, MemoAttachmentResolver]
const extension: ExtensionModule = {
  setup: { component: MemosSetup },
  async initialize() {
    for (const resolver of resolvers) Resolver.register(resolver.type, resolver)
  },
  async dispose() {
    for (const resolver of resolvers) Resolver.unregister(resolver.type, resolver)
  },
}

export default extension
