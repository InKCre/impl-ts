import { configStore } from '../config'
import { createObservabilityClient } from './app'
import type { ObservabilityClient } from './client'
import type { ObservationRecord } from './contracts'

export interface ObservationRecorder {
  client: ObservabilityClient
  peerId: string
  queued: ObservationRecord[]
  sending: boolean
}

const MAX_PENDING_RECORDS = 128
const pending = new Set<Promise<void>>()
let pendingRecords = 0
let warned = false
let current: { url: string; secret: string; recorder: ObservationRecorder } | undefined

export function resetObservationRecorder(): void {
  current = undefined
}

export function captureObservationRecorder(): ObservationRecorder | undefined {
  const meta = configStore.metaConfig
  if (!meta.INKCRE_PGREST_URL) return undefined
  if (
    current?.url === meta.INKCRE_PGREST_URL &&
    current.secret === meta.INKCRE_JWT_SECRET &&
    current.recorder.peerId === meta.INKCRE_PEER_ID
  )
    return current.recorder
  if (pending.size >= MAX_PENDING_RECORDS) return undefined
  const recorder: ObservationRecorder = {
    client: createObservabilityClient(),
    peerId: meta.INKCRE_PEER_ID,
    queued: [],
    sending: false,
  }
  current = { url: meta.INKCRE_PGREST_URL, secret: meta.INKCRE_JWT_SECRET, recorder }
  const preparation = recorder.client
    .prepare()
    .catch(() => {
      if (!warned) console.warn('[Observability] Backend selection is unavailable.')
      warned = true
    })
    .finally(() => pending.delete(preparation))
  pending.add(preparation)
  return recorder
}

export function recordObservation(
  recorder: ObservationRecorder | undefined,
  record: ObservationRecord
): void {
  if (!recorder) return
  if (pendingRecords >= MAX_PENDING_RECORDS) {
    if (!warned) console.warn('[Observability] Recording queue is full; observations were dropped.')
    warned = true
    return
  }
  recorder.queued.push({
    ...record,
    attributes: { ...record.attributes, 'inkcre.peer.id': recorder.peerId },
  })
  pendingRecords++
  if (recorder.sending) return
  recorder.sending = true
  const completion = sendQueued(recorder).finally(() => pending.delete(completion))
  pending.add(completion)
}

async function sendQueued(recorder: ObservationRecorder): Promise<void> {
  while (recorder.queued.length) {
    let batch: ObservationRecord[] | undefined
    try {
      // Observations completed during discovery share its result and a batch request.
      await recorder.client.emitBatch(() => {
        batch = recorder.queued.splice(0)
        return batch
      })
    } catch {
      if (!warned)
        console.warn('[Observability] Recording failed; business work remains available.')
      warned = true
    } finally {
      pendingRecords -= (batch ?? recorder.queued.splice(0)).length
    }
  }
  recorder.sending = false
}

export async function flushObservations(): Promise<void> {
  await Promise.allSettled(pending)
}
