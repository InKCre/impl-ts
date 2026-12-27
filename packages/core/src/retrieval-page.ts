import { z } from 'zod'
import { PeerManager, PeerProtocolResponseSchema, type JsonValue, type PeerRef } from './peer'

export const SearchCursor = z.string().min(1).max(2048)
export const SearchLimit = z.number().int().min(1).max(100)
export const SearchPageLimit = SearchLimit.default(20)
export const SearchText = z.string().trim().min(1)
export const BlockSearchFilters = z.strictObject({
  resolver: z
    .strictObject({ eq: z.string().refine((value) => value.trim().length > 0) })
    .optional(),
  storage: z
    .strictObject({
      eq: z
        .number()
        .int()
        .min(-(2 ** 31))
        .max(2 ** 31 - 1),
    })
    .optional(),
})

/** Routing metadata is supplied by the SDK, never by the response body. */
export type RetrievalPage<T> = T & { readonly peer: PeerRef }

export function retrievalDelegate(
  feature: 'Lexical' | 'Semantic',
  Failure: new (message: string) => Error
) {
  return async function delegate<Result>(
    capability: string,
    schema: z.ZodType<Result>,
    payload: JsonValue,
    routeToPeer: PeerRef | null
  ): Promise<RetrievalPage<Result>> {
    const { peer, response } = await PeerManager.delegateWithPeer(capability, payload, routeToPeer)
    const envelope = PeerProtocolResponseSchema.safeParse(response)
    const prefix = `${feature} retrieval Peer returned`
    if (!envelope.success) throw new Failure(`${prefix} an invalid response`)
    if (envelope.data.status !== 200) throw new Failure(`${prefix} HTTP ${envelope.data.status}`)
    const page = schema.safeParse(envelope.data.body)
    if (!page.success) throw new Failure(`${prefix} an invalid result`)
    return { ...page.data, peer }
  }
}
