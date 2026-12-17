import { readFile } from 'node:fs/promises'
import {
  reportContract,
  repoRoot,
  extensionPackages,
  filesUnder,
  readJson,
  exists,
} from './contract-files.mjs'
import { isDeepStrictEqual } from 'node:util'
import { appTargets, devRoute, localTargets, svcSchema } from './dev-origin.mjs'
import { inspectBrowserRuntimeSource } from './browser-runtime-contract.mjs'

const errors = []

const rootPackage = await readJson('package.json')
const corePackage = await readJson('packages/core/package.json')
for (const name of ['vue', 'pinia', '@vueuse/core', '@inkcre/ui-web']) {
  if (
    name in (corePackage.dependencies ?? {}) ||
    name in (corePackage.optionalDependencies ?? {}) ||
    (name in (corePackage.peerDependencies ?? {}) &&
      corePackage.peerDependenciesMeta?.[name]?.optional !== true)
  ) {
    errors.push(`@inkcre/core must be installable without "${name}"`)
  }
}
const webPackage = await readJson('apps/web/package.json')

const nodeRuntime = rootPackage.devEngines?.runtime
if (
  nodeRuntime?.name !== 'node' ||
  nodeRuntime?.version !== '22.22.3' ||
  nodeRuntime?.onFail !== 'download'
) {
  errors.push('root devEngines.runtime must provision exact Node 22.22.3 through pnpm')
}
if (await exists('.node-version')) {
  errors.push('.node-version must remain absent; pnpm devEngines.runtime owns Node')
}
for (const [path, expectedNodeFile] of [
  ['.github/workflows/ci.yml', 'package.json'],
  ['.github/workflows/pages-cleanup.yml', 'controller/package.json'],
  ['.github/workflows/pages-preview-build.yml', 'candidate/package.json'],
  ['.github/workflows/pages-preview.yml', 'controller/package.json'],
  ['.github/workflows/pages-deploy.yml', 'release/package.json'],
]) {
  const workflow = await readFile(`${repoRoot}/${path}`, 'utf8')
  const configuredNodeFiles = [...workflow.matchAll(/node-version-file:\s*(\S+)/g)].map(
    (match) => match[1]
  )
  if (
    configuredNodeFiles.length === 0 ||
    configuredNodeFiles.some((nodeFile) => nodeFile !== expectedNodeFile)
  ) {
    errors.push(`${path} must derive every Node setup from ${expectedNodeFile}`)
  }
}
if (rootPackage.devDependencies?.portless !== '0.12.0') {
  errors.push('root devDependency "portless" must be exactly "0.12.0" for the Node 22 contract')
}
const commands = {
  dev: 'node scripts/dev.mjs web',
  'dev:ui': 'node scripts/dev.mjs web-ui',
  'dev:all:ui': 'node scripts/dev.mjs web-ui --with-remotes',
  'type-check:ui': 'node scripts/type-check-ui.mjs',
  'dev:webext': 'node scripts/dev.mjs webext',
  'dev:stop': 'node scripts/dev-stop.mjs',
}
for (const [name, command] of Object.entries(commands)) {
  if (rootPackage.scripts?.[name] !== command) errors.push(`${name} must run ${command}`)
}

for (const dependency of ['@cloudflare/workers-types', 'hono', 'wrangler']) {
  if (webPackage.dependencies?.[dependency] || webPackage.devDependencies?.[dependency]) {
    errors.push(`static Web App must not depend on legacy runtime tool "${dependency}"`)
  }
}

for (const path of [
  'apps/web/.env.cloudflare',
  'apps/web/.env.example',
  'apps/web/server/index.ts',
  'apps/web/wrangler.jsonc',
  'deploy/profiles/legacy-endpoints.json',
  'deploy/profiles/production.json',
  'packages/core/src/database/production-profile.ts',
  'packages/core/src/database/profile.ts',
]) {
  if (await exists(path)) {
    errors.push(`legacy runtime/environment surface must remain absent: ${path}`)
  }
}

const extensions = await extensionPackages()
const sourceRoots = [
  'packages/core/src',
  'packages/ext-dev-utils/src',
  'apps/web/src',
  'apps/webext/components',
  'apps/webext/entrypoints',
  'apps/webext/logic',
  ...extensions.map(({ directory }) => `extensions/${directory}/src`),
]
for (const path of (await Promise.all(sourceRoots.map(filesUnder))).flat()) {
  if (!/\.(?:js|mjs|ts|tsx|vue)$/.test(path) || /\.(?:spec|test)\.[cm]?[jt]sx?$/.test(path))
    continue
  const source = await readFile(`${repoRoot}/${path}`, 'utf8')
  errors.push(...inspectBrowserRuntimeSource(source, path))
}

const coreIndex = await readFile(`${repoRoot}/packages/core/src/index.ts`, 'utf8')
for (const legacyExport of ['httpAdapter', 'envAdapter', 'createEnvAdapter']) {
  if (coreIndex.includes(legacyExport)) {
    errors.push(`@inkcre/core public API must not export legacy adapter "${legacyExport}"`)
  }
}

if (svcSchema !== 5) errors.push('svc.json must declare schema 5 development resources')

function checkTarget(name, probeArgs, commandArgs, completion) {
  const target = localTargets[name]
  if (target?.scope !== 'worktree') errors.push(`SVC target "${name}" must be worktree-scoped`)
  const probe = target?.observations?.ready?.probe
  if (probe?.kind !== 'exec' || !isDeepStrictEqual(probe.argv, ['node', ...probeArgs])) {
    errors.push(`SVC target "${name}" must use its worktree identity probe`)
  }
  const ensure = target?.actions?.ensure
  if (!isDeepStrictEqual(ensure?.argv, ['node', ...commandArgs])) {
    errors.push(`SVC target "${name}" must provision through ${commandArgs[0]}`)
  }
  if (ensure?.completion !== completion || !ensure?.conditions?.includes('ready')) {
    errors.push(`SVC target "${name}" must prove its own readiness`)
  }
}

checkTarget(
  'database',
  ['scripts/probe-database.mjs', '${dev.instance}', '--svc'],
  ['scripts/database-runtime.mjs', 'ensure', '${dev.instance}'],
  'exit'
)

const routes = new Set()
for (const name of appTargets) {
  checkTarget(
    name,
    ['scripts/probe-dev.mjs', name, '${dev.instance}'],
    ['scripts/dev.mjs', name],
    'ready'
  )
  try {
    const route = devRoute(name, '0000000000000000')
    if (routes.has(route)) errors.push(`Duplicate SVC route for ${name}`)
    routes.add(route)
  } catch (error) {
    errors.push(error.message)
  }
}

const databaseCompose = await readFile(`${repoRoot}/runtime/database.compose.yml`, 'utf8')
for (const required of [
  '${INKCRE_CORE_IMAGE:?INKCRE_CORE_IMAGE is required}',
  'database-contract:/database-contract',
  '${POSTGRES_PORT:-0}',
  '${POSTGREST_PORT:-0}',
  'PEER_ID: 00000000-0000-4000-8000-000000000002',
  'PEER_LEASE_RENEW_INTERVAL_SECONDS: 1',
]) {
  if (!databaseCompose.includes(required)) {
    errors.push(`database Compose is missing runtime contract fragment "${required}"`)
  }
}
for (const forbidden of [
  '5432:5432',
  '3000:3000',
  'sleep ',
  'CLIENT_BASE_URL:',
  'CLIENT_ID:',
  'CLIENT_NAME:',
  'CORE_PUBLIC_URL:',
]) {
  if (databaseCompose.includes(forbidden)) {
    errors.push(`database Compose contains forbidden fixed-order fragment "${forbidden}"`)
  }
}

const databaseProvider = await readFile(`${repoRoot}/scripts/database-provider.mjs`, 'utf8')
const remoteCompose = await readFile(`${repoRoot}/scripts/remote-compose.sh`, 'utf8')
for (const required of [
  "kind === 'local'",
  "kind === 'external'",
  "kind !== 'ssh'",
  'INKCRE_DATABASE_RUNTIME_DESCRIPTOR',
  "'BatchMode=yes'",
  'ExitOnForwardFailure=yes',
  'svc.local.json',
]) {
  if (!databaseProvider.includes(required)) {
    errors.push(`database provider is missing safety contract "${required}"`)
  }
}
if (remoteCompose.includes('eval ') || !remoteCompose.includes('"$docker_bin" compose')) {
  errors.push('remote Compose runner must preserve argv without eval or shell command construction')
}
const committedDatabaseEnvironment = localTargets.database?.actions?.ensure?.env
if (
  committedDatabaseEnvironment?.INKCRE_DATABASE_SSH_TARGET ||
  committedDatabaseEnvironment?.INKCRE_DATABASE_SSH_DOCKER_BIN ||
  committedDatabaseEnvironment?.INKCRE_DATABASE_RUNTIME_DESCRIPTOR
) {
  errors.push('committed SVC config must not contain machine-specific database provider values')
}

const devScript = await readFile(`${repoRoot}/scripts/dev.mjs`, 'utf8')
if (!devScript.includes("'database'")) {
  errors.push('pnpm dev must ensure the worktree-scoped database capability')
}

for (const path of [
  'apps/web/vite.config.ts',
  'scripts/ui-vite.ts',
  'scripts/ui-source.ts',
  'extensions/remote.ts',
  ...extensions.map(({ directory }) => `extensions/${directory}/vite.config.ts`),
]) {
  const config = await readFile(`${repoRoot}/${path}`, 'utf8')
  if (config.includes('/Volumes/') || config.includes('/Users/'))
    errors.push(`${path} must not persist a machine-specific UI source path`)
}

const wxtConfig = await readFile(`${repoRoot}/apps/webext/wxt.config.ts`, 'utf8')
if (wxtConfig.includes('--remote-debugging-port=9222')) {
  errors.push('WXT development must not reuse the fixed Chromium debugging port 9222')
}
if (!wxtConfig.includes('INKCRE_WXT_PROFILE_DIR')) {
  errors.push('WXT development must use a worktree-owned Chromium profile directory')
}
if (!wxtConfig.includes('INKCRE_CHROMIUM_BINARY') || !wxtConfig.includes('disabled: true')) {
  errors.push('WXT development must make automatic browser launch explicit and optional')
}

reportContract(
  errors,
  ['static/browser-local runtime and worktree development contracts are explicit'],
  {
    targets: Object.keys(localTargets).sort(),
    configAuthority: 'browser-local',
  }
)
