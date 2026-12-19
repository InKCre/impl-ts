import { Resolver, type ExtensionModule } from '@inkcre/core'
import { LexicalResolver } from './resolver'

const extension: ExtensionModule = {
  async initialize() {
    Resolver.register(LexicalResolver.type, LexicalResolver)
  },
  async dispose() {
    Resolver.unregister(LexicalResolver.type, LexicalResolver)
  },
}

export default extension
