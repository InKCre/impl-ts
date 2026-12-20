import { queryOptions, skipToken } from '@tanstack/vue-query'
import { ExtensionModel, listGitHubExtensionReleases } from '@inkcre/core'
import { extensionHostRestoreState } from '@/core'
import type { ExtensionTarget } from '@/extension-peer-control'
import { readExtensionPeerStatus } from '@inkcre/extension-runtime-web'

export const extensionsQuery = queryOptions({
  queryKey: ['extensions'],
  queryFn: () => ExtensionModel.listWithInstallations(),
  retry: (count, error) => count < 2 && String(error).includes('prepared statement'),
  retryDelay: (count) => 100 * (count + 1),
})

export function runtimeQuery(
  name: string,
  target: ExtensionTarget,
  scope: 'list' | 'install' = 'list'
) {
  // Remote hosts can report every extension in one response. Browser getStatus is per module.
  const filter = target.mode === 'remote-host' && scope === 'list' ? undefined : name
  return queryOptions({
    queryKey: ['extension-runtime', target.mode, target.id, filter],
    enabled: target.mode !== 'current-runtime' || extensionHostRestoreState.value !== 'restoring',
    gcTime: 0,
    async queryFn() {
      if (target.mode === 'desired-state') return null
      if (target.mode === 'current-runtime') {
        const status = await target.manager.getStatus(name, target.id)
        return {
          supported_distributions: status.supported_distributions,
          statuses: new Map([[name, status]]),
        }
      }
      const { supported_distributions, extensions } = await readExtensionPeerStatus(
        target.id,
        filter
      )
      return {
        supported_distributions,
        statuses: new Map(extensions.map((row) => [row.name, row])),
      }
    },
  })
}

export const githubReleasesQuery = (repository?: string) =>
  queryOptions({
    queryKey: ['github-releases', repository],
    queryFn: repository === undefined ? skipToken : () => listGitHubExtensionReleases(repository),
    gcTime: 0,
  })
