import {
  type Block,
  Resolver,
  ResolverCache,
  UnknownResolverError,
  type RecallTarget,
} from '../info-base'
import type {
  CompactLexicalRecallResult,
  LexicalRecallMatch,
  LexicalRecallResult,
  LexicalRetrievalMatch,
} from './main'

export interface RecallGroup<
  Match extends LexicalRecallMatch = LexicalRetrievalMatch,
> extends RecallTarget {
  readable: boolean
  matchesTotal?: number
  matches: Match[]
}

export function presentRecallGroups(result: LexicalRecallResult): Promise<RecallGroup[]>
export function presentRecallGroups(
  result: CompactLexicalRecallResult
): Promise<RecallGroup<LexicalRecallMatch>[]>
export async function presentRecallGroups(
  result: CompactLexicalRecallResult
): Promise<RecallGroup<LexicalRecallMatch>[]> {
  if ('matches' in result) return presentLexicalMatches(result.matches)
  const targets = result.groups.map(({ block }) => block)
  return Promise.all(
    result.groups.map(async ({ block, label, matches, matches_total }) => {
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
        matchesTotal: matches_total,
      }
    })
  )
}

async function openTarget(block: Block, match: LexicalRecallMatch, targets?: readonly Block[]) {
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
