import { execFileSync } from 'node:child_process'
import { repoRoot, readJson } from './contract-files.mjs'

export const appTargets = ['web', 'web-ui', 'webext']
const svcConfig = await readJson('svc.json')
export const svcSchema = svcConfig.schema_version
export const localTargets = svcConfig.dev?.resources ?? {}
export const isDevInstance = (id) => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id)

export function devRoute(target, instance) {
  const template = localTargets[target]?.access?.[0]
  const prefix = /^https:\/\/([a-z0-9-]+)-\$\{dev\.instance\}\.localhost\//.exec(template)?.[1]
  if (!appTargets.includes(target) || !prefix || !isDevInstance(instance))
    throw new Error(`Invalid worktree route for ${target}`)
  return `${prefix}-${instance}`
}

export function resolveDevOrigin(target, instance) {
  const hostname = `${devRoute(target, instance)}.localhost`
  const routes = execFileSync(`${repoRoot}/node_modules/.bin/portless`, ['list'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 3_000,
  })
  const origin = routes
    .split('\n')
    .map((line) => line.match(/(https:\/\/([a-z0-9.-]+\.localhost)(?::[0-9]+)?)(?=\s|$)/))
    .find((match) => match?.[2] === hostname)?.[1]
  if (!origin) throw new Error(`Portless has no HTTPS route for ${hostname}`)
  return new URL(origin)
}
