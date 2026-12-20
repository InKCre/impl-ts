import { Resolver, type Block } from '@inkcre/core'
import { extensionHostRestoreState } from '@/core'

export function readerFor(block: Block): ReturnType<typeof Resolver.findClass> | 'restoring' {
  const reader = Resolver.findClass(block.resolver)
  if (reader) return reader
  const state = extensionHostRestoreState.value
  return state === 'idle' || state === 'restoring' ? 'restoring' : undefined
}
