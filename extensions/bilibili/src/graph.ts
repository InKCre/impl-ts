import type { FavoritePage } from './normalize.ts'
import {
  NativeIdSchema,
  resolverTypes,
  type BilibiliRecord,
  type Membership,
  type User,
} from './schema.ts'

type FavoriteRecord = Exclude<BilibiliRecord, { kind: 'membership' }>

const identities = new Map<string, [FavoriteRecord['kind'], string]>([
  [resolverTypes.user, ['user', 'mid']],
  [resolverTypes.folder, ['folder', 'id']],
  [resolverTypes.video, ['video', 'aid']],
])

export function nativeKey(resolver: string, content: Record<string, unknown>): string | null {
  const identity = identities.get(resolver)
  if (!identity) return null
  const [kind, field] = identity
  const id = NativeIdSchema.safeParse(content[field])
  return id.success ? `${kind}:${id.data}` : null
}

function merge<T extends object>(current: T, previous?: object): T {
  const fields = { ...current }
  for (const key in fields) if (fields[key] === undefined) delete fields[key]
  return { ...previous, ...fields }
}

export function favoriteGraph(account: User, page: FavoritePage) {
  const records = new Map<string, FavoriteRecord>()
  const memberships = new Map<string, Membership>()
  const authors = new Map<string, { video: string; user: string }>()
  function add(value: FavoriteRecord) {
    const key = nativeKey(resolverTypes[value.kind], value.record)
    if (!key) throw new Error('B 站对象缺少可确认的原生身份。')
    value.record = merge(value.record, records.get(key)?.record)
    records.set(key, value)
    return key
  }
  const owner = add({ kind: 'user', record: account })
  add({ kind: 'user', record: page.owner })
  const folder = add({ kind: 'folder', record: page.folder })
  for (const item of page.items) {
    const video = add({ kind: 'video', record: item.video })
    memberships.set(video, merge(item.membership, memberships.get(video)))
    if (item.uploader) {
      const user = add({ kind: 'user', record: item.uploader })
      authors.set(`${video}:${user}`, { video, user })
    }
  }
  return { records, owner, folder, memberships, authors: [...authors.values()] }
}
