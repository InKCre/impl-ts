import type { Block } from '../block'
import type { Relation } from '../relation'
import { Resolver } from './base'

interface CacheEntry {
  resolver: Resolver
  timestamp: number
}

export class ResolverCache {
  private static cache: Map<number, CacheEntry> = new Map()

  static async getResolver<T extends Resolver = Resolver>(
    block: Block,
    relations?: Relation[]
  ): Promise<T> {
    const resolverClass = Resolver.getClass(block.resolver)
    const cached = this.cache.get(block.id)

    const timestamp = block.updated_at.getTime()
    if (cached?.timestamp === timestamp && cached.resolver.constructor === resolverClass)
      return cached.resolver as T

    if (cached) this.invalidate(block.id)
    const resolver = new resolverClass(block, relations)
    this.cache.set(block.id, { resolver, timestamp })
    return resolver as T
  }

  static invalidate(blockId: number): void {
    void this.cache.get(blockId)?.resolver.dispose()
    this.cache.delete(blockId)
  }

  static clear(): void {
    for (const entry of this.cache.values()) void entry.resolver.dispose()
    this.cache.clear()
  }

  static size(): number {
    return this.cache.size
  }
}
