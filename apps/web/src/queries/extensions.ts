import { queryOptions, skipToken } from '@tanstack/vue-query'
import { ExtensionModel, listGitHubExtensionReleases } from '@inkcre/core'
import { extensionHostRestoreState } from '@/core'
import { observeExtensionPeer, type ExtensionTarget } from '@/extension-peer-control'

export const extensionsQuery = queryOptions({
  queryKey: ['extensions'],
  queryFn: () => ExtensionModel.listWithInstallations(),
  retry: (count, error) => count < 2 && String(error).includes('prepared statement'),
  retryDelay: (count) => 100 * (count + 1),
})

export const runtimeQuery = (name: string, target: ExtensionTarget) =>
  queryOptions({
    queryKey: ['extension-runtime', name, target.id, target.mode],
    enabled: target.mode !== 'current-runtime' || extensionHostRestoreState.value !== 'restoring',
    queryFn: () => observeExtensionPeer(target, name),
    gcTime: 0,
  })

export const githubReleasesQuery = (repository?: string) =>
  queryOptions({
    queryKey: ['github-releases', repository],
    queryFn: repository === undefined ? skipToken : () => listGitHubExtensionReleases(repository),
    gcTime: 0,
  })
