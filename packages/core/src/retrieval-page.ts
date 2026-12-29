import { z } from 'zod'
import type { PeerRef } from './peer'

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
