import { browser } from 'wxt/browser'
import type { CollectionOperation, CollectionResult } from './runtime'

export type { Browser } from 'wxt/browser'
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string }

export async function collectionMessage<K extends CollectionOperation>(
  message: { type: K } & Record<string, unknown>
): Promise<CollectionResult<K>> {
  const response: Reply<CollectionResult<K>> | undefined =
    await browser.runtime.sendMessage(message)
  if (!response?.ok) throw new Error(response?.error ?? '扩展后台没有响应，请重新打开扩展。')
  return response.value
}
