import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolveDatabaseProviderConfig } from './database-provider.mjs'
import {
  compose,
  ensureDatabaseRuntime,
  exists,
  repoRoot,
  runtimeCredentials,
  runtimeDirectory,
  stopDatabaseRuntime,
  waitForRuntime,
} from './database-runtime-lib.mjs'

export async function withE2eDatabase(lane, run) {
  const instance = `e2e-${randomUUID()}`
  const directory = runtimeDirectory(instance)
  const evidence = `${repoRoot}/test-results/database/${lane}/${instance}`
  let credentials

  function redact(value) {
    return Object.entries(credentials ?? {}).reduce(
      (redacted, [name, secret]) =>
        name === 'format' ? redacted : redacted.replaceAll(secret, `[REDACTED:${name}]`),
      value
    )
  }

  try {
    if (resolveDatabaseProviderConfig().kind === 'external') {
      process.env.INKCRE_DATABASE_PROVIDER = process.env.INKCRE_E2E_DATABASE_PROVIDER ?? 'ssh'
    }
    if (resolveDatabaseProviderConfig().kind === 'external') {
      throw new Error('Browser acceptance requires an owned local or SSH database runtime')
    }
    const candidateReceipt = process.env.INKCRE_E2E_CORE_CANDIDATE
    const coreCandidate = candidateReceipt === undefined ? undefined : JSON.parse(candidateReceipt)
    const state = await ensureDatabaseRuntime(instance, { coreCandidate })
    credentials = await runtimeCredentials(instance)
    await waitForRuntime(state)
    console.log(
      JSON.stringify({
        lane,
        database_instance: state.identity,
        core_image: state.core_image,
        core_source_revision: state.core_source_revision,
        database_contract: state.contract_revision,
        migration_head: state.migration_head,
        schema_digest: state.schema_digest,
      })
    )
    await run(state, credentials.JWT_SECRET)
  } catch (error) {
    process.exitCode = 1
    const failure = error instanceof Error ? (error.stack ?? error.message) : String(error)
    const hasRuntime = await exists(`${directory}/runtime.json`)
    await mkdir(evidence, { recursive: true })
    try {
      if (hasRuntime) credentials ??= await runtimeCredentials(instance)
      const message = redact(failure)
      console.error(message)
      await writeFile(`${evidence}/orchestration-error.txt`, `${message}\n`)

      if (hasRuntime) {
        const logs = compose(instance, ['logs', '--no-color'], { timeout: 30_000 })
        await writeFile(`${evidence}/compose.log`, redact(logs))
      }
    } catch (logError) {
      console.error(`Could not record ${lane} failure evidence: ${redact(String(logError))}`)
    }
  } finally {
    try {
      if (await exists(`${directory}/runtime.json`)) await stopDatabaseRuntime(instance)
    } catch (cleanupError) {
      console.error(`E2E cleanup failed for ${instance}: ${redact(String(cleanupError))}`)
      process.exitCode = 1
    }
  }
}
