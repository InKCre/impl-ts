import { browser } from 'wxt/browser'

export function siteMatchPattern(value: string): string {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('只支持 HTTP(S) 站点权限。')
  return `${url.protocol}//${url.hostname}/*`
}

export function hasSitePermission(url: string) {
  return browser.permissions.contains({ origins: [siteMatchPattern(url)] })
}

export function requestSites(urls: string[]) {
  return browser.permissions.request({ origins: [...new Set(urls.map(siteMatchPattern))] })
}

export async function syncSiteScript(
  script: 'collection' | 'browser-bridge',
  readOrigins: () => Promise<string[]>
) {
  const bridge = script === 'browser-bridge'
  const id = bridge ? 'inkcre-browser-bridge-v1' : 'inkcre-auto-collection'
  const ids = (await browser.scripting.getRegisteredContentScripts())
    .map((entry) => entry.id)
    .filter((name) => (bridge ? name.startsWith('inkcre-browser-') : name === id))
  if (ids.length) await browser.scripting.unregisterContentScripts({ ids })
  if (bridge && !import.meta.env.CHROME) return

  const matches: string[] = []
  for (const pattern of new Set((await readOrigins()).map(siteMatchPattern))) {
    if (await browser.permissions.contains({ origins: [pattern] })) matches.push(pattern)
  }
  if (matches.length)
    await browser.scripting.registerContentScripts([
      {
        id,
        matches,
        js: [`content-scripts/${script}.js`],
        runAt: bridge ? 'document_start' : 'document_idle',
        allFrames: false,
        persistAcrossSessions: true,
      },
    ])
}
