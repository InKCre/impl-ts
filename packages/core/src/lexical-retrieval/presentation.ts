import {
  type Block,
  Resolver,
  ResolverCache,
  UnknownResolverError,
  type RecallTarget,
} from '../info-base'
import { CapabilityDelegationUnavailable, type PeerRef } from '../peer'
import {
  LexicalRetrievalManager,
  type LexicalRetrievalMatch,
  type LexicalRetrievalRequest,
  type LexicalTargetsResult,
} from './main'

export interface RecallGroup extends RecallTarget {
  readable: boolean
  matches: LexicalRetrievalMatch[]
}

export async function retrieveRecallGroups(
  request: LexicalRetrievalRequest,
  routeToPeer: PeerRef | null = null
): Promise<RecallGroup[]> {
  let result: LexicalTargetsResult
  try {
    result = await LexicalRetrievalManager.retrieveTargets(request, routeToPeer)
  } catch (error) {
    // An executed search must never be repeated against a different capability.
    if (!(error instanceof CapabilityDelegationUnavailable)) throw error
    const legacy = await LexicalRetrievalManager.retrieve(request, routeToPeer)
    return presentLexicalMatches(legacy.matches)
  }
  const targets = result.groups.map(({ block }) => block)
  return Promise.all(
    result.groups.map(async ({ block, label, matches }) => {
      const first = matches[0]!
      const display = await openTarget(block, first, targets)
      const reader = display?.block.id === block.id ? display : null
      return {
        block,
        label: reader?.label ?? label,
        description: reader?.description ?? '',
        excerpt: reader?.excerpt ?? first.excerpt,
        readable: reader !== null,
        matches,
      }
    })
  )
}

async function openTarget(block: Block, match: LexicalRetrievalMatch, targets?: readonly Block[]) {
  try {
    const resolver = await ResolverCache.getResolver(block)
    return await resolver.getRecallTarget(match, targets)
  } catch (error) {
    if (error instanceof UnknownResolverError) return null
    throw error
  }
}

export async function presentLexicalMatches(
  matches: LexicalRetrievalMatch[]
): Promise<RecallGroup[]> {
  const owners = await Resolver.collectRecallOwners(matches)
  // Keep the excerpt of the first hit. Resolve each reading target only once.
  const pending = new Map<number, Promise<RecallTarget | null>>()
  const targets = await Promise.all(
    matches.map((match) => {
      const block = owners.get(match.block.id) ?? match.block
      const target = pending.get(block.id) ?? openTarget(block, match)
      pending.set(block.id, target)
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
