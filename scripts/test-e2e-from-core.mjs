import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readJson, localDocker } from './core-release-lib.mjs'
import { configureOwnedCandidateProvider, runDatabaseDocker } from './database-provider.mjs'

const args = process.argv.slice(2)
const registryMode = args[0] === '--registry'
if (registryMode) args.shift()
const reuseReceipt = args[0] === '--core-receipt'
if (reuseReceipt) args.shift()
const [source, lane = registryMode ? 'web' : 'both', ...filters] = args
const laneScripts = {
  web: 'scripts/test-e2e.mjs',
  webext: 'scripts/test-webext-e2e.mjs',
}
const usage = registryMode
  ? 'Usage: pnpm test:e2e:registry <impl-py worktree|--core-receipt path> (via ext-reg registry:verify-browser)'
  : 'Usage: pnpm test:e2e:core <impl-py worktree|--core-receipt path> [web|webext|both] [-- Playwright args]'
if (!reuseReceipt && (source === '--help' || source === '-h')) {
  console.log(usage)
  process.exit(0)
}
if (
  !source ||
  source.startsWith('--') ||
  (registryMode && args.length !== 1) ||
  (lane !== 'both' && !Object.hasOwn(laneScripts, lane))
) {
  console.error(usage)
  process.exit(2)
}
if (
  registryMode &&
  (!process.env.INKCRE_E2E_REGISTRY_ORIGIN || !process.env.INKCRE_E2E_REGISTRY_TOKEN)
) {
  throw new Error('Start the isolated Registry with ext-reg: pdm run registry:verify-browser')
}
const { INKCRE_E2E_REGISTRY_TOKEN: registryToken, ...buildEnvironment } = process.env

const provider = configureOwnedCandidateProvider()
let receipt
if (reuseReceipt) {
  receipt = await readJson(resolve(source))
} else {
  const sourceDirectory = resolve(source)
  const pdm = (pdmArgs) =>
    execFileSync('pdm', pdmArgs, {
      cwd: sourceDirectory,
      encoding: 'utf8',
      env: buildEnvironment,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  if (!Object.hasOwn(JSON.parse(pdm(['run', '--json'])), 'core:candidate')) {
    throw new Error(`Core worktree does not declare the core:candidate task: ${sourceDirectory}`)
  }
  const idCommand = ['info', '--format', '{{.ID}}']
  const sourceDaemon = localDocker(idCommand)
  if (!sourceDaemon || runDatabaseDocker(provider, idCommand) !== sourceDaemon) {
    throw new Error(
      'Select the same Docker daemon for the Core build and the TypeScript database provider'
    )
  }
  receipt = JSON.parse(pdm(['run', 'core:candidate']))
  const evidence = resolve('test-results/core-candidates')
  await mkdir(evidence, { recursive: true })
  const directory = await mkdtemp(join(evidence, 'candidate-'))
  const savedReceipt = join(directory, 'core-receipt.json')
  await writeFile(savedReceipt, `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(`[core-candidate] Reuse with --core-receipt ${JSON.stringify(savedReceipt)}`)
}

const playwrightArgs = registryMode
  ? ['--grep', 'GitHub MF']
  : filters[0] === '--'
    ? filters.slice(1)
    : filters
for (const script of lane === 'both' ? Object.values(laneScripts) : [laneScripts[lane]]) {
  const result = spawnSync(process.execPath, [script, ...playwrightArgs], {
    env: {
      ...process.env,
      INKCRE_E2E_CORE_CANDIDATE: JSON.stringify(receipt),
      INKCRE_E2E_REGISTRY_ORIGIN: registryMode ? process.env.INKCRE_E2E_REGISTRY_ORIGIN : undefined,
      INKCRE_E2E_REGISTRY_TOKEN: registryMode ? registryToken : undefined,
    },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
