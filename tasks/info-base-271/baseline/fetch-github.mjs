import { dirname, resolve, sep } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'

const root = resolve(process.argv[2])
const origin = 'https://preview-client-web-pr-272.inkcre-client-web.pages.dev'
const sha = '32aeb2605d0e57b1aaa7a12e51c9dc1118a4b486'
const candidate = await (await fetch(origin + '/preview-candidate.json')).json()
if (candidate.source_revision !== sha)
  throw new Error('The preview has moved. Use the saved assets or a local build of ' + sha)
const manifestPath = candidate.distributions
  .map(({ manifest }) => manifest)
  .find((path) => path.includes('/inkcre/github/'))
const base = new URL('.', origin + manifestPath)
const seen = new Set()
const modules = ['mf-manifest.json', 'remoteEntry.js']
while (modules.length) {
  const batch = modules.splice(0).filter((file) => {
    if (seen.has(file)) return false
    seen.add(file)
    return true
  })
  const refs = await Promise.all(
    batch.map(async (file) => {
      const path = resolve(root, file)
      if (!path.startsWith(root + sep)) throw new Error('Asset path escapes destination')
      const asset = new URL(file, base)
      if (asset.origin !== origin || !asset.pathname.startsWith(base.pathname))
        throw new Error('Unexpected preview asset URL')
      const response = await fetch(asset, { redirect: 'error' })
      if (!response.ok || response.headers.get('content-type')?.includes('text/html'))
        throw new Error('Missing preview asset ' + file)
      const content = Buffer.from(await response.arrayBuffer())
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, content)
      if (!path.endsWith('.js')) return []
      const matches = [
        ...content
          .toString()
          .matchAll(/["']((?:\.\/|assets\/)[a-zA-Z0-9._/-]+\.(?:m?js|css))["']/g),
      ]
      return matches.map((match) =>
        match[1].startsWith('assets/')
          ? match[1]
          : new URL(match[1], new URL(file, base)).pathname.slice(base.pathname.length)
      )
    })
  )
  modules.push(...refs.flat())
}
await writeFile(
  resolve(root, 'fixture-release.json'),
  JSON.stringify({
    sourceRevision: sha,
    version: manifestPath.split('/')[4],
    assets: seen.size,
  })
)
console.log('Cached ' + seen.size + ' checked preview assets at ' + root)
