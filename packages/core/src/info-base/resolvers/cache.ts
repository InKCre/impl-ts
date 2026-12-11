import type { Block } from '../block'
import type { Relation } from '../relation'
import { Resolver } from './base'

interface CacheEntry {
  resolver: Resolver
  blockUpdatedAt: Date
}

export class ResolverCache {
  private static cache: Map<number, CacheEntry> = new Map()

  /**
   * Get or create a resolver for a block.
   * Returns cached resolver if block hasn't been updated since caching.
   * Creates new resolver if cache miss or block has been updated.
   *
   * @param block - The block to resolve
   * @param relations - Optional pre-loaded relations
   * @returns Resolver instance
   */
  static async getResolver<T extends Resolver = Resolver>(
    block: Block,
    relations?: Relation[]
  ): Promise<T> {
    const resolverClass = Resolver.getClass(block.resolver)
    const cached = this.cache.get(block.id)

    if (cached) {
      const cachedTime = cached.blockUpdatedAt.getTime()
      const currentTime = block.updated_at?.getTime() ?? 0
      if (cachedTime === currentTime && cached.resolver.constructor === resolverClass) {
        return cached.resolver as T
      }
      void cached.resolver.dispose()
      this.cache.delete(block.id)
    }

    const resolver = new resolverClass(block, relations)

    this.cache.set(block.id, {
      resolver,
      blockUpdatedAt: block.updated_at ?? new Date(),
    })

    return resolver as T
  }

  /**
   * Invalidate a specific cache entry.
   * Called when a block is updated externally.
   *
   * @param blockId - The block ID to invalidate
   */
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
