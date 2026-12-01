import { execFileSync } from 'node:child_process'
import { repoRoot } from './database-runtime-lib.mjs'
import { withE2eDatabase } from './e2e-database.mjs'

function run(command, args, options = {}) {
  execFileSync(command, args, {
    cwd: repoRoot,
    env: options.env ?? process.env,
    stdio: 'inherit',
    timeout: options.timeout ?? 300_000,
  })
}

await withE2eDatabase('webext', (state, jwtSecret) => {
  run('pnpm', ['--filter', '@inkcre/core', 'build'])
  run('pnpm', ['--filter', '@inkcre/webext', 'build'])
  run(
    'pnpm',
    ['exec', 'playwright', 'test', '--project', 'browser-extension', ...process.argv.slice(2)],
    {
      // Playwright owns its suite deadline so reporters and teardown can finish.
      timeout: 0,
      env: {
        ...process.env,
        INKCRE_E2E_WEBEXT_PGREST: state.urls.postgrest,
        INKCRE_E2E_WEBEXT_JWT_SECRET: jwtSecret,
      },
    }
  )
})
