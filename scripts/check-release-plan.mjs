import { appendFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assembleReleasePlan } from '@changesets/assemble-release-plan'
import { readConfig } from '@changesets/config'
import { readPreState } from '@changesets/pre'
import { readChangesets } from '@changesets/read'
import { getPackages } from '@manypkg/get-packages'
import { readAssociation } from './verify-native-extension-distribution.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const packages = await getPackages(repoRoot)
const [configuration, changesets, preState] = await Promise.all([
  readConfig(repoRoot, packages),
  readChangesets(repoRoot),
  readPreState(repoRoot),
])
for (const warning of configuration.warnings) console.warn(warning)
if (!configuration.config) throw new Error(configuration.errors.join('\n'))

// Use the same complete inputs as changeset version, independent of local Git refs.
const plan = assembleReleasePlan(changesets, packages, configuration.config, preState)
const releases = new Map(plan.releases.map((release) => [release.name, release]))
const candidate = (metadata) => ({
  ...metadata,
  version: releases.get(metadata.name)?.newVersion ?? metadata.version,
})

const core = candidate(
  packages.packages.find((pkg) => pkg.packageJson.name === '@inkcre/core').packageJson
)
const coreIntents = releases.get(core.name)?.changesets ?? []
console.log(
  `[release-plan] ${core.name}@${core.version}; ${plan.releases.length} planned package releases`
)
if (coreIntents.length) {
  console.log(
    `[release-plan] Host Changesets: ${coreIntents.map((id) => `.changeset/${id}.md`).join(', ')}`
  )
}

let count = 0
for (const pkg of packages.packages) {
  if (!pkg.packageJson.inkcre?.module_federation) continue
  count += 1
  try {
    readAssociation(candidate(pkg.packageJson), core)
  } catch (error) {
    console.error(
      `[release-plan] ${relative(repoRoot, pkg.dir)}/package.json (inkcre.module_federation): ${error.message}`
    )
    process.exitCode = 1
  }
}
if (process.exitCode) {
  console.error(
    '[release-plan] Review the Host Changesets and coordinate the affected MF compatibility ranges before building the candidate.'
  )
} else {
  console.log(`[release-plan] ${count} workspace Module Federation declarations checked.`)
  if (process.env.GITHUB_OUTPUT) {
    const needed = changesets.length > 0 || preState?.mode === 'exit'
    await appendFile(process.env.GITHUB_OUTPUT, `needed=${needed}\n`)
  }
}
