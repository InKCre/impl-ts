import { browser } from 'wxt/browser'
import { idbResult, transaction, readLocal } from './store'

const protectedKeys = [
  'inkcre_app_config',
  'inkcreApi',
  'inkcreApiConnections',
  'llmProviders',
  'tasks',
] as const
function assertExtensionOrigin() {
  if (!['chrome-extension:', 'moz-extension:'].includes(location.protocol))
    throw new Error('连接和旧配置仅允许扩展自身页面读取。')
}
export async function readLegacyValue(key: (typeof protectedKeys)[number]): Promise<unknown> {
  assertExtensionOrigin()
  return (await readLocal('legacy', key)) ?? null
}
export async function migrateLegacyStorage() {
  assertExtensionOrigin()
  const snapshot = await browser.storage.local.get([...protectedKeys])
  const keys = protectedKeys.filter((key) => Object.hasOwn(snapshot, key))
  if (!keys.length) return
  await transaction(['legacy'], 'readwrite', async (tx) => {
    const store = tx.objectStore('legacy')
    for (const key of keys) {
      if ((await idbResult(store.get(key))) === undefined)
        await idbResult(store.put(snapshot[key], key))
    }
  })
  await browser.storage.local.remove(keys)
}
