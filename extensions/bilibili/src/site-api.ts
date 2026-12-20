import type { BrowserPage } from '@inkcre/core'

export const apiOrigin = 'https://api.bilibili.com'

export async function readJson(
  page: BrowserPage,
  path: string,
  parameters: Record<string, string> = {}
) {
  const url = new URL(path, apiOrigin)
  url.search = new URLSearchParams(parameters).toString()
  return page.evaluate(async (address) => {
    const response = await fetch(address, { credentials: 'include' })
    if (!response.ok) throw new Error(`B 站请求失败（HTTP ${response.status}）。`)
    return response.json() as Promise<unknown>
  }, url.href)
}
