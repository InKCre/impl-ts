import { browser } from 'wxt/browser'
import type { CollectionOperation, CollectionResult } from './runtime'

export type { Browser } from 'wxt/browser'
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string }

export async function reply<T>(work: Promise<T>): Promise<Reply<T>> {
  try {
    return { ok: true, value: await work }
  } catch (error) {
    return {
      ok: false,
      error:
        error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : String(error),
    }
  }
}

export function collectionMessage<K extends CollectionOperation>(
  message: { type: K } & Record<string, unknown>
): Promise<CollectionResult<K>> {
  return request<CollectionResult<K>>(message)
}

export async function request<T>(message: object): Promise<T> {
  const response: Reply<T> | undefined = await browser.runtime.sendMessage(message)
  if (!response?.ok) throw new Error(response?.error ?? '扩展后台没有响应，请重新打开扩展。')
  return response.value
}
