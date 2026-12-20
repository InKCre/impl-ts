import type { Component } from 'vue'
import { Resolver, type Block, type SolvedContentRendererProps } from '@inkcre/core'
import { extensionHostRestoreState } from '@/core'

export type ResolvedView = SolvedContentRendererProps & { renderer: Component }

export function readerFor(block: Block): ReturnType<typeof Resolver.findClass> | 'restoring' {
  const reader = Resolver.findClass(block.resolver)
  if (reader) return reader
  const state = extensionHostRestoreState.value
  return state === 'idle' || state === 'restoring' ? 'restoring' : undefined
}
