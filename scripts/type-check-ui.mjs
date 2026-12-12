import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { createUiSourceTsconfig, uiSourceFromArgs } from './ui-source.ts'

const appRoot = resolve(import.meta.dirname, '../apps/web')
let ui
try {
  ui = uiSourceFromArgs(process.argv.slice(2))
} catch (error) {
  console.error(`[ui-source] ${error.message}`)
  process.exit(2)
}

const runtime = mkdtempSync(resolve(tmpdir(), 'inkcre-ui-check-'))
try {
  const config = resolve(runtime, 'tsconfig.json')
  writeFileSync(config, JSON.stringify(createUiSourceTsconfig(ui, appRoot, runtime)))
  const result = spawnSync('pnpm', ['exec', 'vue-tsc', '--noEmit', '--project', config], {
    cwd: appRoot,
    stdio: 'inherit',
  })
  if (result.error) console.error(result.error.message)
  process.exitCode = result.status ?? 1
} finally {
  rmSync(runtime, { recursive: true, force: true })
}
