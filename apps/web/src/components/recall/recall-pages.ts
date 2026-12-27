import type {
  CompactLexicalRecallResult,
  LexicalRecallMatch,
  PeerRef,
  RetrievalPage,
} from '@inkcre/core'

export type SearchPosition = { peer: PeerRef; cursor: string }
export type LexicalPage = RetrievalPage<CompactLexicalRecallResult>

export function searchPosition(
  page: RetrievalPage<{ next_cursor?: string | null }>
): SearchPosition | null {
  return page.next_cursor ? { peer: page.peer, cursor: page.next_cursor } : null
}

/** Keep the original order when a refreshed hit overlaps the previous page. */
export function mergeMatches<Match extends LexicalRecallMatch>(
  previous: readonly Match[],
  next: readonly Match[]
): Match[] {
  const matches = new Map(previous.map((row) => [row.block.id, row]))
  for (const row of next) matches.set(row.block.id, row)
  return [...matches.values()]
}

export function mergeGroups<Group extends { block: { id: number }; matches: LexicalRecallMatch[] }>(
  previous: readonly Group[],
  next: readonly Group[]
): Group[] {
  const groups = new Map(previous.map((group) => [group.block.id, group]))
  for (const group of next) {
    const first = groups.get(group.block.id)
    groups.set(
      group.block.id,
      first ? { ...first, matches: mergeMatches(first.matches, group.matches) } : group
    )
  }
  return [...groups.values()]
}

/** Only retained while extension readers are loading. Resume at the last delivered page. */
export function appendLexicalPage(
  previous: LexicalPage | undefined,
  page: LexicalPage
): LexicalPage {
  if (!previous) return page
  if ('groups' in previous && 'groups' in page)
    return { ...page, groups: mergeGroups(previous.groups, page.groups) }
  if ('matches' in previous && 'matches' in page)
    return { ...page, matches: mergeMatches(previous.matches, page.matches) }
  throw new Error('Unexpected lexical continuation format')
}
