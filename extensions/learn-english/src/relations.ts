import { Block, TextResolver, type Resolver } from '@inkcre/core'
import { lexicalSchema, lexicalType } from './schema'

const relationNames = ['synonyms', 'antonyms', 'etymology', 'deliberate practice'] as const
export type LexicalRelationName = (typeof relationNames)[number]

export type RelationGroup = {
  role: LexicalRelationName | 'translation'
  language?: string
  targets: { id: number; text: string | null }[]
}

function title(block: Block) {
  if (block.storage !== null) return null
  if (block.resolver === TextResolver.type) return block.content.trim() || null
  if (block.resolver === lexicalType) return lexicalSchema.parse(JSON.parse(block.content)).text
  return null
}

export async function loadLexicalRelations(
  resolver: Resolver,
  refresh = false
): Promise<RelationGroup[]> {
  const { id } = resolver.block
  const relations = await resolver.getRelations({ refresh })
  const groups = new Map<
    string,
    { role: RelationGroup['role']; language?: string; ids: Set<number> }
  >()
  const ids = new Set<number>()
  for (const relation of relations) {
    const outgoing = relation.from_ === id
    const target = outgoing ? relation.to_ : relation.from_
    if (target === id) continue

    const name = relationNames.find((name) => name === relation.content)
    const language =
      outgoing && relation.content.startsWith('in:') ? relation.content.slice(3).trim() : ''
    const role = language ? 'translation' : name
    if (!role || (!outgoing && role !== 'synonyms' && role !== 'antonyms')) continue
    const key = language ? 'in:' + language : role

    const group = groups.get(key) ?? {
      role,
      language: language || undefined,
      ids: new Set<number>(),
    }
    group.ids.add(target)
    ids.add(target)
    groups.set(key, group)
  }

  const blocks = new Map((await Block.getMany(ids)).map((block) => [block.id, block]))
  return [...groups.values()].flatMap(({ role, language, ids }) => {
    const targets = [...ids].flatMap((id) => {
      const block = blocks.get(id)
      return block ? [{ id, text: title(block) }] : []
    })
    return targets.length ? [{ role, language, targets }] : []
  })
}
