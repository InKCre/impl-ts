import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { repoRoot } from './contract-files.mjs'
import { appTargets, devRoute } from './dev-origin.mjs'

import { describeDatabaseProvider, resolveDatabaseProviderSelection } from './database-provider.mjs'
import { checkDatabaseTools, requireTool } from './dev-prerequisites.mjs'
import { uiSourceForVite, uiSourceFromArgs } from './ui-source.ts'

const target = process.argv[2]
if (!appTargets.includes(target)) {
  console.error(`Usage: node scripts/dev.mjs <${appTargets.join('|')}>`)
  process.exit(2)
}

async function run(command, args, options = {}) {
  const child = spawn(command, args, { cwd: repoRoot, stdio: 'inherit', ...options })
  const interrupt = () => child.kill('SIGINT')
  const terminate = () => child.kill('SIGTERM')
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', terminate)
  try {
    const [code] = await once(child, 'close')
    return code ?? 1
  } catch (error) {
    console.error(`[dev] Failed to start ${command}: ${error.message}`)
    return 1
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}

async function runDeclaredTarget() {
  const instance = process.env.SVC_DEV_INSTANCE
  const declaredTarget = process.env.SVC_DEV_TARGET

  if (!instance || declaredTarget !== target) {
    console.error('[dev] SVC did not provide the expected worktree target identity.')
    return 1
  }

  const isWebTarget = target !== 'webext'
  if (target === 'web-ui') {
    try {
      uiSourceForVite('serve')
    } catch (error) {
      console.error(`[ui-source] ${error.message}`)
      return 2
    }
  }

  const name = devRoute(target, instance)
  const cwd = `${repoRoot}/${isWebTarget ? 'apps/web' : 'apps/webext'}`
  const command = isWebTarget ? ['pnpm', 'exec', 'vite'] : ['node', '../../scripts/dev-wxt.mjs']

  return run('pnpm', ['exec', 'portless', name, ...command], {
    cwd,
    env: {
      ...process.env,
      INKCRE_DEV_INSTANCE: instance,
      INKCRE_DEV_TARGET: target,
    },
  })
}

async function main() {
  if (process.env.SVC_DEV_TARGET) return runDeclaredTarget()

  const commandArgs = process.argv.slice(3)
  if (commandArgs[0] === '--') commandArgs.shift()
  if (target === 'web' && commandArgs[0] === '--core-source') {
    const { launchWebWithCoreSource } = await import('./dev-from-core.mjs')
    return launchWebWithCoreSource(commandArgs.slice(1))
  }
  const withRemotes = commandArgs.includes('--with-remotes')
  if (target === 'web-ui') {
    try {
      const ui = uiSourceFromArgs(commandArgs.filter((arg) => arg !== '--with-remotes'))
      process.env.INKCRE_UI_SOURCE_ROOT = ui.root
      console.warn(
        `[ui-source] NON-RELEASE source overlay: @inkcre/ui-web@${ui.version} from ${ui.root}`
      )
    } catch (error) {
      console.error(`[ui-source] ${error.message}`)
      return 2
    }
  } else if (commandArgs.length > 0) {
    const usage = 'Usage: pnpm dev [--core-source <impl-py worktree> [--headless]]'
    if (target === 'web' && commandArgs.length === 1 && commandArgs[0] === '--help') {
      console.log(usage)
      return 0
    }
    console.error(target === 'web' ? usage : `Unexpected options for the ${target} target`)
    return 2
  }

  requireTool('svc')
  const selection = resolveDatabaseProviderSelection({ forSvc: true })
  const provider = describeDatabaseProvider(selection)
  console.log(`[dev] ${target} in ${repoRoot}; database ${provider}`)
  checkDatabaseTools(selection.provider)
  const databaseExit = await run('svc', ['dev', 'ensure', 'database', '--repo', repoRoot, '--json'])
  if (databaseExit !== 0) {
    console.error(`[dev] Database startup failed for ${provider}; run pnpm doctor for details.`)
    return databaseExit
  }
  const status = await run('svc', ['dev', 'ensure', target, '--repo', repoRoot, '--json'])
  if (status !== 0) return status
  console.log('[dev] Inspect with pnpm dev:status; stop with pnpm dev:stop.')
  return withRemotes ? run('pnpm', ['-r', '--filter', './extensions/*', 'dev']) : 0
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`[dev] ${error.message}`)
  process.exitCode = 1
}
