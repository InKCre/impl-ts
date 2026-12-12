import { execFileSync } from 'node:child_process'
import { access, readFile, readdir, realpath } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { repoRoot, exists, filesUnder, readJson, hasCoreEntry } from './contract-files.mjs'
import { checkBrowserSources, checkBrowserBuild } from './browser-runtime-contract.mjs'
import { inspectNativeModuleFederation } from './verify-native-extension-distribution.mjs'

const jsonOutput = process.argv.includes('--json')
const coreRoot = `${repoRoot}/packages/core`
const errors = []

checkBrowserSources(errors)

async function requireFile(path) {
  try {
    await access(path)
  } catch {
    errors.push(`missing build output: ${relative(repoRoot, path)}`)
  }
}

await Promise.all(
  [
    'packages/core/dist/index.js',
    'packages/core/dist/index.d.ts',
    'packages/core/dist/index.d.ts.map',
    'apps/web/dist/index.html',
    'apps/webext/.output/chrome-mv3/manifest.json',
    'apps/webext/.output/chrome-mv3/content-scripts/collection.js',
    'apps/webext/.output/chrome-mv3/options.html',
    'apps/webext/.output/chrome-mv3/popup.html',
    'extensions/github/dist/web/remoteEntry.js',
    'extensions/bilibili/dist/web/remoteEntry.js',
    'extensions/caldav/dist/web/remoteEntry.js',
    'extensions/local-files/dist/web/remoteEntry.js',
    'extensions/mail/dist/web/remoteEntry.js',
    'extensions/memos/dist/web/remoteEntry.js',
    'extensions/twitter/dist/web/remoteEntry.js',
  ].map((path) => requireFile(`${repoRoot}/${path}`))
)

for (const entry of await readdir(`${repoRoot}/extensions`, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const directory = `${repoRoot}/extensions/${entry.name}`
  let metadata
  try {
    metadata = await readJson(`extensions/${entry.name}/package.json`)
  } catch (error) {
    if (error.code === 'ENOENT') continue
    throw error
  }
  if (!metadata.inkcre?.module_federation) continue
  try {
    await inspectNativeModuleFederation({
      packagePath: `${directory}/package.json`,
      corePackagePath: `${coreRoot}/package.json`,
      artifactDirectory: `${directory}/dist/web`,
    })
    if (entry.name === 'twitter') {
      const manifest = await readJson(`extensions/${entry.name}/dist/web/mf-manifest.json`)
      if (!manifest.shared?.some((shared) => shared.name === '@inkcre/ui-web')) {
        errors.push('Twitter UI components must share @inkcre/ui-web with the Host')
      }
    }
  } catch (error) {
    errors.push(`${metadata.name} native distribution inspection failed: ${error.message}`)
  }
}

const twitterRemoteEntry = `${repoRoot}/extensions/twitter/dist/web/remoteEntry.js`
try {
  const content = await readFile(twitterRemoteEntry, 'utf8')
  if (/\/twitter\/(?:client-web|web)\//.test(content)) {
    errors.push('Twitter remote entry retains an absolute application artifact base')
  }
  if (!content.includes('./assets/')) {
    errors.push(
      'Twitter remote entry does not reference its chunks through a relative artifact base'
    )
  }
} catch (error) {
  errors.push(`Twitter remote entry inspection failed: ${error.message}`)
}

if (await exists('packages/core/dist/index.cjs')) {
  errors.push('unexpected CommonJS output: packages/core/dist/index.cjs')
}

try {
  for (const path of await filesUnder('packages/core/dist')) {
    if (!path.endsWith('.js')) continue
    const file = resolve(repoRoot, path)
    const code = await readFile(file, 'utf8')
    const sourceMap = code.trimEnd().match(/(?:^|\n)\/\/# sourceMappingURL=([^\r\n]+)$/)?.[1]
    if (sourceMap) await requireFile(resolve(dirname(file), sourceMap))
  }
} catch (error) {
  errors.push(`@inkcre/core source map inspection failed: ${error.message}`)
}

if (await exists('apps/web/dist/_worker.js')) {
  errors.push('unexpected Worker output: apps/web/dist/_worker.js')
}
await checkBrowserBuild('apps/web/dist', 'static web output', errors)
await checkBrowserBuild('apps/webext/.output/chrome-mv3', 'browser extension output', errors)

if (!hasCoreEntry(await readJson('packages/core/package.json'))) {
  errors.push('packages/core/package.json does not match the ESM-only dist contract')
}

const consumerPackage = `${repoRoot}/apps/web/node_modules/@inkcre/core`
try {
  const resolvedPackage = await realpath(consumerPackage)
  const expectedPackage = await realpath(coreRoot)
  if (resolvedPackage !== expectedPackage) {
    errors.push(`@inkcre/core workspace link resolves to unexpected path: ${resolvedPackage}`)
  }
} catch (error) {
  errors.push(`@inkcre/core workspace resolution failed: ${error.message}`)
}

try {
  execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', "await import('@inkcre/core')"],
    {
      cwd: `${repoRoot}/apps/web`,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
    }
  )
} catch (error) {
  errors.push(`@inkcre/core ESM consumer smoke failed: ${error.message}`)
}

const result = {
  ok: errors.length === 0,
  package: '@inkcre/core',
  format: 'esm',
  entry: 'packages/core/dist/index.js',
  types: 'packages/core/dist/index.d.ts',
  errors,
}

if (jsonOutput) {
  console.log(JSON.stringify(result, null, 2))
} else if (result.ok) {
  console.log(
    '[OK] browser artifacts are environment-neutral and @inkcre/core resolves through its ESM dist contract'
  )
} else {
  for (const error of errors) {
    console.error(`[ERROR] ${error}`)
  }
}

process.exitCode = result.ok ? 0 : 1
