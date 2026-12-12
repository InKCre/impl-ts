import {
  ExtensionModel,
  ExtensionParticipationModel,
  getGitHubExtensionRelease,
  type Peer,
  type ExtensionParticipation,
  type ExtensionRuntimeStatus,
  type NativeDistribution,
} from '@inkcre/core'
import {
  EXTENSION_MANAGEMENT_CAPABILITY,
  manageExtensionOnPeer,
  readExtensionPeerStatus,
  type ExtensionManager,
  type RegistryReleaseReader,
} from '@inkcre/extension-runtime-web'

export type ExtensionTarget =
  | { mode: 'current-runtime'; id: string; manager: ExtensionManager }
  | { mode: 'remote-host' | 'desired-state'; id: string }

export function extensionTarget(
  peer: Peer,
  currentPeerId: string,
  livePeerIds: ReadonlySet<string>,
  manager: ExtensionManager
): ExtensionTarget {
  const { id } = peer
  if (id === currentPeerId) return { mode: 'current-runtime', id, manager }
  if (livePeerIds.has(id)) {
    try {
      if (peer.capabilitySnapshot().some((cap) => cap.id === EXTENSION_MANAGEMENT_CAPABILITY))
        return { mode: 'remote-host', id }
    } catch {
      // An unreadable capability snapshot cannot authorize a remote command.
    }
  }
  return { mode: 'desired-state', id }
}

export async function observeExtensionPeer(
  target: ExtensionTarget,
  name: string
): Promise<{
  supported_distributions: NativeDistribution[]
  status: ExtensionRuntimeStatus | null
}> {
  if (target.mode === 'current-runtime')
    return {
      supported_distributions: ['module_federation'],
      status: await target.manager.getStatus(name, target.id),
    }
  if (target.mode === 'desired-state') return { supported_distributions: [], status: null }
  const response = await readExtensionPeerStatus(target.id, name)
  return {
    supported_distributions: response.supported_distributions,
    status: response.extensions.find((row) => row.name === name) ?? null,
  }
}

export async function setExtensionPeerEnabled(
  target: ExtensionTarget,
  name: string,
  enabled: boolean
) {
  if (target.mode === 'current-runtime')
    return enabled
      ? target.manager.enable(name, target.id)
      : target.manager.disable(name, target.id)
  if (target.mode === 'remote-host')
    return manageExtensionOnPeer(target.id, {
      action: enabled ? 'enable' : 'disable',
      extension: name,
    })
  const pin = await ExtensionParticipationModel.get(target.id, name)
  if (!pin) throw new Error('Select a version for this Peer first.')
  return pin.setEnabled(enabled)
}

export async function removeExtensionFromPeer(target: ExtensionTarget, name: string) {
  if (target.mode === 'current-runtime') return target.manager.uninstall(name, target.id)
  if (target.mode === 'remote-host')
    return manageExtensionOnPeer(target.id, { action: 'unselect', extension: name })
  const pin = await ExtensionParticipationModel.get(target.id, name)
  await pin?.remove()
}

export async function selectExtensionPeerVersion(
  target: ExtensionTarget,
  input: {
    name: string
    nickname: string
    releases: RegistryReleaseReader
    version: string
    sourceRepository?: string | null
    distribution: NativeDistribution
  }
): Promise<ExtensionParticipation | ExtensionRuntimeStatus> {
  if (input.distribution !== 'python' && input.distribution !== 'module_federation')
    throw new Error('此分发的安装方式需由对应 Peer 处理。')
  if (target.mode === 'current-runtime') {
    if (input.distribution !== 'module_federation')
      throw new Error('This Peer supports Module Federation.')
    return target.manager.install(
      { name: input.name, version: input.version, sourceRepository: input.sourceRepository },
      target.id
    )
  }
  if (target.mode === 'remote-host') {
    return manageExtensionOnPeer(target.id, {
      action: 'select',
      extension: input.name,
      distribution: input.distribution,
      version: input.version,
      ...(input.sourceRepository !== undefined && { source_repository: input.sourceRepository }),
    })
  }
  const previous = await ExtensionParticipationModel.get(target.id, input.name)
  if (previous?.distribution !== input.distribution)
    throw new Error('Connect this Peer to verify its supported distributions.')
  const source =
    input.sourceRepository === undefined ? previous.source_repository : input.sourceRepository
  if (source) await getGitHubExtensionRelease(source, input.name, input.distribution, input.version)
  else await input.releases.getRelease(input.name, input.version, true, input.distribution)
  await ExtensionModel.install({ name: input.name, nickname: input.nickname })
  return ExtensionParticipationModel.select({
    name: input.name,
    peerId: target.id,
    distribution: input.distribution,
    version: input.version,
    expectedVersion: previous.version,
    expectedSourceRepository: previous.source_repository ?? null,
    sourceRepository: input.sourceRepository,
  })
}
