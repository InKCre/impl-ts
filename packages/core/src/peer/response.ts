import type { ZodType } from 'zod'
import { PeerProtocolResponseSchema, type JsonValue } from './contracts'

type DelegationError = new (message: string) => Error

export function peerResponse(
  value: JsonValue,
  status: 200 | 204,
  label: string,
  Failure: DelegationError
) {
  const response = PeerProtocolResponseSchema.safeParse(value)
  if (!response.success) throw new Failure(`${label} Peer returned an invalid response`)
  const { data } = response
  const hasBody = Object.prototype.hasOwnProperty.call(data, 'body')
  if (data.status !== status || hasBody !== (status === 200)) {
    throw new Failure(`${label} Peer returned HTTP ${data.status}`)
  }
  return data.body
}

export function retrievalResult<T>(
  value: JsonValue,
  schema: ZodType<T>,
  label: string,
  Failure: DelegationError
): T {
  const result = schema.safeParse(peerResponse(value, 200, label, Failure))
  if (!result.success) throw new Failure(`${label} Peer returned an invalid result`)
  return result.data
}
