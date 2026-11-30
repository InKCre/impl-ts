import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const routePrefixes = { web: 'client-web', 'web-ui': 'client-web-ui', webext: 'webext' }

export function resolveDevOrigin(target, instance) {
  const prefix = routePrefixes[target]
  if (!prefix || !/^[a-f0-9]{16}$/.test(instance ?? '')) {
    throw new Error('Invalid worktree route identity')
  }
  const hostname = `${prefix}-${instance}.localhost`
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
