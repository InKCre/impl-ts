import { execFileSync, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { localDocker } from './core-release-lib.mjs'
import {
  assertLocalDatabaseAccess,
  resolveDatabaseProviderConfig,
  runDatabaseDocker,
} from './database-provider.mjs'

const [source, lane = 'both', ...filters] = process.argv.slice(2)
const laneScripts = {
  web: 'scripts/test-e2e.mjs',
  webext: 'scripts/test-webext-e2e.mjs',
}
if (source === '--help' || source === '-h') {
  console.log('Usage: pnpm test:e2e:core <impl-py worktree> [web|webext|both] [Playwright args]')
  process.exit(0)
}
if (!source || (lane !== 'both' && !Object.hasOwn(laneScripts, lane))) {
  console.error('Usage: pnpm test:e2e:core <impl-py worktree> [web|webext|both] [Playwright args]')
  process.exit(2)
}

const sourceDirectory = resolve(source)
const sourceOrigin = JSON.parse(
  execFileSync('pdm', ['run', '--json'], {
    cwd: sourceDirectory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
)
if (!Object.hasOwn(sourceOrigin, 'core:candidate')) {
  throw new Error(`Core worktree does not declare the core:candidate task: ${sourceDirectory}`)
}

let provider = resolveDatabaseProviderConfig()
if (provider.kind === 'external' && process.env.INKCRE_E2E_DATABASE_PROVIDER) {
  process.env.INKCRE_DATABASE_PROVIDER = process.env.INKCRE_E2E_DATABASE_PROVIDER
  provider = resolveDatabaseProviderConfig()
  if (provider.kind === 'external') {
    throw new Error('Browser acceptance requires an owned local or SSH database runtime')
  }
}
if (provider.kind !== 'ssh') {
  const endpoint =
    (!process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST) ||
    localDocker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
  // The SSH provider also makes loopback ports reachable by the browser.
  const target = endpoint.match(/^ssh:\/\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})$/)?.[1]
  if (target && (!process.env.INKCRE_DATABASE_PROVIDER || provider.kind === 'external')) {
    process.env.INKCRE_DATABASE_PROVIDER = 'ssh'
    process.env.INKCRE_DATABASE_SSH_TARGET = target
  } else if (provider.kind === 'external') {
    process.env.INKCRE_DATABASE_PROVIDER = 'local'
  }
  provider = resolveDatabaseProviderConfig()
}
if (provider.kind === 'local') assertLocalDatabaseAccess(provider)
const idCommand = ['info', '--format', '{{.ID}}']
const sourceDaemon = localDocker(idCommand)
if (!sourceDaemon || runDatabaseDocker(provider, idCommand) !== sourceDaemon) {
  throw new Error(
    'Select the same Docker daemon for the Core build and the TypeScript database provider'
  )
}

const receipt = execFileSync('pdm', ['run', 'core:candidate'], {
  cwd: sourceDirectory,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
})
for (const script of lane === 'both' ? Object.values(laneScripts) : [laneScripts[lane]]) {
  const args = filters[0] === '--' ? filters.slice(1) : filters
  const result = spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, INKCRE_E2E_CORE_CANDIDATE: receipt.trim() },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
