import { DatabaseFailure, materialClient } from './database'
import { hasSitePermission } from './permissions'
import {
  allowsAutomatic,
  connection,
  type OutboxItem,
  importRequestActive,
  outbox,
  outboxItem,
  settings,
  updateOutbox,
} from './store'

let coordination = Promise.resolve()
export function coordinate<T>(action: () => Promise<T>): Promise<T> {
  const work = coordination.then(action)
  coordination = work.then(
    () => undefined,
    () => undefined
  )
  return work
}
function priority(item: OutboxItem) {
  return item.automatic ? 2 : item.importId ? 1 : 0
}

export async function retryBlocked(
  item: OutboxItem | undefined,
  scope: 'single' | 'resume' = 'single'
) {
  // A previous attempt may already have written part of the material.
  if (item?.state === 'blocked')
    await updateOutbox({
      ...item,
      state: 'sending',
      manualRetry: scope === 'single' && item.importId ? true : undefined,
      error: undefined,
    })
}

export async function deliverBatch(attempted: Set<string>): Promise<number> {
  const candidates = (await outbox())
    .filter((item) => item.state !== 'confirmed')
    .sort((a, b) => priority(a) - priority(b) || a.createdAt - b.createdAt)
  let dispatched = 0
  for (const item of candidates) {
    if (dispatched >= 3) break
    if (item.state === 'blocked' || attempted.has(item.id)) continue
    const claimed = await coordinate(async () => {
      if (item.automatic) {
        // A newer observation can replace an unsent one while another request is in flight.
        if (!(await outboxItem(item.id))) return false
        if (!allowsAutomatic(await settings(), item.url)) return false
        if (!(await hasSitePermission(item.url))) return false
      }
      if (
        item.importId &&
        !item.manualRetry &&
        !(await importRequestActive(item.importId, item.id))
      )
        return false
      if (item.state === 'pending') await updateOutbox({ ...item, state: 'sending' })
      return true
    })
    if (!claimed) continue
    dispatched++
    attempted.add(item.id)
    try {
      const target = await connection(item.connectionId)
      const { command, error: _error, manualRetry: _retry, ...entry } = item
      const receipt = await materialClient(target).submit(command)
      if (receipt.request_id !== item.id || receipt.mode !== command.mode)
        throw new Error('提交回执与本机请求不匹配。')
      await coordinate(() => updateOutbox({ ...entry, state: 'confirmed', receipt }))
    } catch (error) {
      const blocked =
        error instanceof DatabaseFailure &&
        error.status >= 400 &&
        error.status < 500 &&
        ![408, 429].includes(error.status)
      await coordinate(() =>
        updateOutbox({
          ...item,
          state: blocked ? 'blocked' : 'sending',
          manualRetry: blocked ? undefined : item.manualRetry,
          error: error instanceof Error ? error.message : String(error),
        })
      )
    }
  }
  return dispatched
}
