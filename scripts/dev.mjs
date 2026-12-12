import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { uiSourceForVite, uiSourceFromArgs } from './ui-source.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const target = process.argv[2]
const supportedTargets = new Set(['web', 'web-ui', 'webext'])

if (!supportedTargets.has(target)) {
  console.error(`Usage: node scripts/dev.mjs <${[...supportedTargets].join('|')}>`)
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

  const isWebTarget = target === 'web' || target === 'web-ui'
  if (target === 'web-ui') {
    try {
      uiSourceForVite('serve')
    } catch (error) {
      console.error(`[ui-source] ${error.message}`)
      return 2
    }
  }

  const routePrefix =
    target === 'web-ui' ? 'client-web-ui' : target === 'web' ? 'client-web' : 'webext'
  const name = `${routePrefix}-${instance}`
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

  for (const name of ['database', target]) {
    const code = await run('svc', ['dev', 'ensure', name, '--repo', repoRoot, '--json'])
    if (code) return code
  }
  return withRemotes ? run('pnpm', ['-r', '--filter', './extensions/*', 'dev']) : 0
}

process.exitCode = await main()
