import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

import { chromium } from '@playwright/test'
import { CONFIG_STORAGE_KEY } from '../packages/core/src/config/types.ts'
import { readExternalDatabaseDescriptor } from './database-provider.mjs'
import { resolveDevOrigin } from './dev-origin.mjs'
import { requireTool } from './dev-prerequisites.mjs'
import {
  readiness,
  repoRoot,
  runtimeCredentials,
  runtimeState,
  waitForRuntime,
} from './database-runtime-lib.mjs'

const exec = promisify(execFile)
const instancePattern = /^[a-f0-9]{16}$/

async function ensureTarget(target, cwd, env) {
  const argv = ['dev', 'ensure', target, '--repo', cwd, '--json']
  let result
  try {
    const { stdout } = await exec('svc', argv, { cwd, env, timeout: 660_000 })
    result = JSON.parse(stdout)
  } catch (error) {
    try {
      result = JSON.parse(error.stdout)
    } catch {
      throw new Error(`Could not run SVC for ${target} in ${cwd}: ${error.message}`)
    }
  }
  const instance = result.coordination?.workspace_instance
  if (
    !['completed', 'ready', 'reused'].includes(result.status) ||
    !instancePattern.test(instance ?? '')
  ) {
    const reason =
      result.error?.message ?? result.message ?? result.status ?? 'unrecognized receipt'
    const log = result.execution?.log_path
    throw new Error(`SVC ${target} in ${cwd}: ${reason}${log ? `; log: ${log}` : ''}`)
  }
  return instance
}

export async function launchWebWithCoreSource(args) {
  const [source, mode, ...extra] = args
  if (!source || source.startsWith('-') || (mode && mode !== '--headless') || extra.length) {
    console.error('Usage: pnpm dev --core-source <impl-py worktree> [--headless]')
    return 2
  }

  requireTool('svc')
  requireTool('pdm')
  const coreRoot = await realpath(source)
  const coreEnv = { ...process.env }
  if (coreEnv.INKCRE_DATABASE_PROVIDER === 'external') delete coreEnv.INKCRE_DATABASE_PROVIDER
  const { stdout } = await exec('pdm', ['run', '--json'], { cwd: coreRoot, env: coreEnv })
  if (!Object.hasOwn(JSON.parse(stdout), 'dev:database')) {
    throw new Error(`Core worktree does not declare the dev:database task: ${coreRoot}`)
  }
  console.log(`[core-source] Preparing ${coreRoot}`)
  const coreInstance = await ensureTarget('database', coreRoot, coreEnv)
  const descriptor = join(coreRoot, '.runtime', 'database', coreInstance, 'runtime.json')
  const backend = readExternalDatabaseDescriptor({ descriptor })
  if (backend.identity !== coreInstance) {
    throw new Error('Core development descriptor does not match the selected worktree instance')
  }

  process.env.INKCRE_DATABASE_PROVIDER = 'external'
  process.env.INKCRE_DATABASE_RUNTIME_DESCRIPTOR = descriptor
  const state = await runtimeState(backend.identity)
  readiness(state.identity)
  await waitForRuntime(state)
  const credentials = await runtimeCredentials(state.identity)
  if (typeof credentials.JWT_SECRET !== 'string' || !credentials.JWT_SECRET) {
    throw new Error('Selected Core development runtime has no browser credential')
  }
  const webInstance = await ensureTarget('web', repoRoot, process.env)
  const url = resolveDevOrigin('web', webInstance)

  const id = randomUUID()
  const config = {
    INKCRE_PGREST_URL: state.urls.postgrest,
    INKCRE_JWT_SECRET: credentials.JWT_SECRET,
    INKCRE_PEER_ID: randomUUID(),
  }
  const storage = {
    ...config,
    activeConnectionId: id,
    connections: [{ id, name: basename(coreRoot), config }],
  }
  const postgrest = new URL(state.urls.postgrest)
  const observation = {
    consumer: 'client-web',
    web: url.href,
    web_worktree: repoRoot,
    web_instance: webInstance,
    database_provider: 'external',
    database_configuration: '--core-source',
    core_worktree: coreRoot,
    core_instance: state.runtime_instance,
    source_revision: state.core_source_revision,
    source_fingerprint: state.source_fingerprint,
    migration_head: state.migration_head,
    postgrest: postgrest.origin + postgrest.pathname,
    stop_web: 'pnpm dev:stop (from the Web worktree)',
    stop_core: 'svc dev stop database (from the selected Core worktree)',
  }
  console.log(`[core-source] Starting the browser for Web instance ${webInstance}.`)
  const headless = mode === '--headless'
  const browser = await chromium.launch({ headless })
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: {
        cookies: [],
        origins: [
          {
            origin: url.origin,
            localStorage: [{ name: CONFIG_STORAGE_KEY, value: JSON.stringify(storage) }],
          },
        ],
      },
    })
    const page = await context.newPage()
    const peerEndpoint = new URL('peers', state.urls.postgrest)
    const connected = page.waitForResponse((response) => {
      const observed = new URL(response.url())
      return (
        response.ok() &&
        response.request().method() === 'GET' &&
        observed.origin === peerEndpoint.origin &&
        observed.pathname === peerEndpoint.pathname
      )
    })
    await Promise.all([connected, page.goto(url.href)])
    console.log(JSON.stringify({ ...observation, connected: true }))
    if (!headless && browser.isConnected() && !page.isClosed()) {
      await Promise.race([
        page.waitForEvent('close', { timeout: 0 }),
        browser.waitForEvent('disconnected'),
      ])
    }
  } finally {
    await browser.close()
  }
  return 0
}
