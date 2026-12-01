import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { availablePort, compose, repoRoot } from './database-runtime-lib.mjs'
import { withE2eDatabase } from './e2e-database.mjs'
import { captureCandidates, publishCandidates } from './publish-first-party-extensions.mjs'

const registryOrigin = process.env.INKCRE_E2E_REGISTRY_ORIGIN
const registryToken = process.env.INKCRE_E2E_REGISTRY_TOKEN
delete process.env.INKCRE_E2E_REGISTRY_TOKEN

async function publishRegistryFixture() {
  if (!registryOrigin) return
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/.test(registryOrigin) || !registryToken) {
    throw new Error('MF acceptance requires the isolated loopback Registry and its fixture token')
  }
  const deliveryDirectory = await mkdtemp(join(tmpdir(), 'inkcre-mf-acceptance-'))
  try {
    const git = (args) =>
      execFileSync('git', args, {
        cwd: repoRoot,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit'],
      })
    const head = git(['rev-parse', 'HEAD']).toString().trim()
    const localChanges = git(['diff', '--binary', '--no-ext-diff', 'HEAD'])
    const revision = localChanges.length
      ? `${head}+${createHash('sha256').update(localChanges).digest('hex')}`
      : head
    const options = {
      workspace: repoRoot,
      deliveryDirectory,
      registryUrl: registryOrigin,
      provenance: {
        source_repository: 'https://github.com/InKCre/impl-ts',
        source_revision: revision,
        build_id: basename(deliveryDirectory),
      },
    }
    const plan = await captureCandidates({ ...options, extensionDirectories: new Set(['github']) })
    if (plan.candidates.length !== 1 || plan.candidates[0].name !== 'inkcre/github') {
      throw new Error('The empty Registry must receive exactly one GitHub MF Release')
    }
    console.log(`[registry] GitHub MF source revision ${revision}`)
    await publishCandidates({ ...options, token: registryToken })
  } finally {
    await rm(deliveryDirectory, { recursive: true, force: true })
  }
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: repoRoot,
    env: options.env ?? process.env,
    stdio: 'inherit',
    timeout: options.timeout ?? 300_000,
  })
}

function developmentFingerprint(instance) {
  return compose(instance, [
    'run',
    '--rm',
    '--no-deps',
    '--entrypoint',
    'python',
    'init',
    '-c',
    'from app.database_contract.catalog import development_baseline_fingerprint as f; print(f())',
  ]).trim()
}

async function waitForWeb(url) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch {
      // Vite preview is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`built web artifact did not become ready at ${url}`)
}

await withE2eDatabase('web', async (state, jwtSecret) => {
  const instance = state.identity
  const baseline = developmentFingerprint(instance)

  run('pnpm', ['--filter', '@inkcre/web', 'build-only'])
  run('pnpm', ['--filter', '@inkcre/ext-github...', '--filter', '@inkcre/ext-mail', 'build'])
  await publishRegistryFixture()
  const webPort = await availablePort()
  const webUrl = `http://127.0.0.1:${webPort}/`
  const preview = spawn(
    'pnpm',
    [
      '--filter',
      '@inkcre/web',
      'exec',
      'vite',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(webPort),
      '--strictPort',
    ],
    {
      cwd: repoRoot,
      env: process.env,
      stdio: 'inherit',
    }
  )
  try {
    await waitForWeb(webUrl)
    run(
      'pnpm',
      ['exec', 'playwright', 'test', '--project', 'web-database', ...process.argv.slice(2)],
      {
        // Playwright owns its suite deadline so reporters and teardown can finish.
        timeout: 0,
        env: {
          ...process.env,
          INKCRE_E2E_CORE_URL: state.urls.core,
          INKCRE_E2E_POSTGREST_URL: state.urls.postgrest,
          INKCRE_E2E_WEB_URL: webUrl,
          INKCRE_E2E_JWT_SECRET: jwtSecret,
        },
      }
    )
  } finally {
    preview.kill('SIGTERM')
  }

  compose(instance, [
    'run',
    '--rm',
    '--no-deps',
    'init',
    'python',
    'scripts/container.py',
    'db',
    'reset-dev',
    '--confirm',
    'reset-development-data',
  ])
  if (developmentFingerprint(instance) !== baseline) {
    throw new Error('reset-dev did not restore the deterministic E2E baseline')
  }
})
