import { Resolver, ResolverCache, UnknownResolverError, type RecallTarget } from '../info-base'
import type { LexicalRetrievalMatch } from './main'

export interface RecallGroup extends RecallTarget {
  readable: boolean
  matches: LexicalRetrievalMatch[]
}

export async function presentLexicalMatches(
  matches: LexicalRetrievalMatch[]
): Promise<RecallGroup[]> {
  const owners = await Resolver.collectRecallOwners(matches)
  async function openTarget(match: LexicalRetrievalMatch) {
    try {
      const resolver = await ResolverCache.getResolver(owners.get(match.block.id) ?? match.block)
      return await resolver.getRecallTarget(match)
    } catch (error) {
      if (error instanceof UnknownResolverError) return null
      throw error
    }
  }
  // Keep the excerpt of the first hit. Resolve each reading target only once.
  const pending = new Map<number, Promise<RecallTarget | null>>()
  const targets = await Promise.all(
    matches.map((match) => {
      const id = owners.get(match.block.id)?.id ?? match.block.id
      const target = pending.get(id) ?? openTarget(match)
      pending.set(id, target)
      return target
    })
  )
  const groups = new Map<number, RecallGroup>()
  for (const [index, match] of matches.entries()) {
    const target = targets[index]
    const block = target?.block ?? match.block
    const existing = groups.get(block.id)
    if (existing) {
      existing.matches.push(match)
      continue
    }
    groups.set(block.id, {
      block,
      label: target?.label ?? match.label,
      description: target?.description ?? '',
      excerpt: target?.excerpt ?? match.excerpt,
      readable: target != null,
      matches: [match],
    })
  }
  return [...groups.values()]
}
