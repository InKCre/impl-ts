import { Resolver, type ExtensionModule } from '@inkcre/core'

type ResolverClass = ReturnType<typeof Resolver.getClass>

export function resolverLifecycle(...classes: ResolverClass[]) {
  return {
    initialize: async () => {
      for (const resolver of classes) Resolver.register(resolver.type, resolver)
    },
    dispose: async () => {
      for (const resolver of classes) Resolver.unregister(resolver.type, resolver)
    },
  } satisfies ExtensionModule
}
